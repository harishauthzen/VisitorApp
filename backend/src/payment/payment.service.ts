import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    Optional,
    UnauthorizedException,
} from '@nestjs/common';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { InjectRepository } from '@nestjs/typeorm';
import { EventRegistration } from '../events/event-registration.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { Repository } from 'typeorm';
import { EventService } from '../events/event.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { MailService } from '../mail/mail.service.js';
import { DocumentGeneratorService } from '../mail/document-generator.service.js';

function getDateTimePartsInZone(date: Date, timeZone: string): {
    date: string;
    timeSeconds: number;
} {
    let parts: Intl.DateTimeFormatPart[];
    try {
        parts = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        }).formatToParts(date);
    } catch {
        parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'UTC',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        }).formatToParts(date);
    }
    const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    return {
        date: `${values.year}-${values.month}-${values.day}`,
        timeSeconds:
            Number(values.hour) * 3600 + Number(values.minute) * 60 + Number(values.second),
    };
}

function parseTimeSeconds(value: string): number {
    const [hours = '0', minutes = '0', seconds = '0'] = String(value || '').split(':');
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
}

@Injectable()
export class PaymentService {

    constructor(
        @InjectRepository(EventRegistration)
        private readonly registrationRepository: Repository<EventRegistration>,
        private readonly eventService: EventService,
        @Optional()
        private readonly notificationsService?: NotificationsService,
        @Optional()
        private readonly mailService?: MailService,
        @Optional()
        private readonly documentGenerator?: DocumentGeneratorService,
    ) { }

    async getPayment(id: number, userId: number) {
        const getPaymentDetails = await this.registrationRepository.findOne({ where: { id , userId } });
        if (!getPaymentDetails) {
            throw new NotFoundException(`Unable to find payment details`);
        }
        return getPaymentDetails;
    }

    async createPayment(dto: CreatePaymentDto , userId: number) {

        if (dto.userId !== userId) {
            throw new UnauthorizedException(`You are not authorized to make payment for this user`);
        }

        await this.eventService.expirePendingRegistrations();
        
        if (process.env.NODE_ENV === 'production') {
            throw new ForbiddenException(
                'Demo payment confirmation is disabled in production',
            );
        }

        return this.registrationRepository.manager.transaction(async (manager) => {
            const registrationRepository = manager.getRepository(EventRegistration);
            const findPayment = await registrationRepository.findOne({
                where: { id: dto.id, userId },
                lock: { mode: 'pessimistic_write' },
            });

            if (!findPayment) {
                throw new NotFoundException(`Unable to find payment details`);
            }

            if (findPayment.status === 'confirmed') {
                return { message: 'Payment already done', paymentDetails: findPayment };
            }
            if (findPayment.status !== 'pending') {
                throw new BadRequestException('This registration is no longer payable');
            }
            const now = new Date();
            if (findPayment.holdExpiresAt && findPayment.holdExpiresAt <= now) {
                throw new BadRequestException('The reservation hold expired. Please book again.');
            }

            let timeZone = 'UTC';
            let eventRecord: EventEntity | null = null;
            if (findPayment.eventId) {
                const eventRepository = manager.getRepository(EventEntity);
                eventRecord = await eventRepository?.findOne({
                    where: { id: findPayment.eventId },
                });
                if (!eventRecord) {
                    throw new BadRequestException('This event is no longer available for payment.');
                }
                const eventEnd = new Date(eventRecord.endDate);
                if (!Number.isNaN(eventEnd.getTime()) && eventEnd <= now) {
                    throw new BadRequestException(
                        'This event has already ended and this reservation is no longer payable.',
                    );
                }
                timeZone = eventRecord.timeZone || 'UTC';
            }

            if (findPayment.selectedDate) {
                const selectedDatePart = String(findPayment.selectedDate).trim().slice(0, 10);
                const nowParts = getDateTimePartsInZone(now, timeZone);
                if (/^\d{4}-\d{2}-\d{2}$/.test(selectedDatePart)) {
                    if (selectedDatePart < nowParts.date) {
                        throw new BadRequestException(
                            'The visit date for this reservation has already passed.',
                        );
                    }
                    if (
                        findPayment.slotEndTimeSnapshot
                        && selectedDatePart === nowParts.date
                        && parseTimeSeconds(findPayment.slotEndTimeSnapshot) <= nowParts.timeSeconds
                    ) {
                        throw new BadRequestException(
                            'The selected time slot for this reservation has already ended.',
                        );
                    }
                }
            }

            findPayment.status = 'confirmed';
            const paymentDetails = await registrationRepository.save(findPayment);
            const regRef = paymentDetails.publicId || `#${paymentDetails.id}`;
            const evName = paymentDetails.eventNameSnapshot || eventRecord?.name || 'your event';

            await this.notificationsService?.notifyUser(userId, {
                type: 'payment_confirmed',
                category: 'booking',
                severity: 'success',
                title: 'Ticket confirmed — QR pass ready',
                message: `Payment confirmed for ${evName} (${paymentDetails.quantity} ${paymentDetails.quantity === 1 ? 'pass' : 'passes'}). View your entry QR code.`,
                actionUrl: `/registrations/${regRef}`,
                entityRef: regRef,
            });

            if (eventRecord?.organizerId && eventRecord.organizerId !== userId) {
                await this.notificationsService?.notifyUser(eventRecord.organizerId, {
                    type: 'payment_received',
                    category: 'booking',
                    severity: 'success',
                    title: `Booking confirmed (${regRef})`,
                    message: `${paymentDetails.attendeeName || 'A visitor'} confirmed ${paymentDetails.quantity} ${paymentDetails.quantity === 1 ? 'pass' : 'passes'} for ${evName}.`,
                    actionUrl: `/admin/registrations/${regRef}`,
                    entityRef: regRef,
                    actorName: paymentDetails.attendeeName || null,
                });
            }

            if (paymentDetails.email && this.mailService) {
                try {
                    const ticketPdf = this.documentGenerator
                        ? await this.documentGenerator.generateTicketPdfBuffer({
                              registration: paymentDetails,
                              event: eventRecord,
                          })
                        : undefined;
                    const receiptPdf = this.documentGenerator
                        ? await this.documentGenerator.generateReceiptPdfBuffer({
                              registration: paymentDetails,
                              event: eventRecord,
                          })
                        : undefined;
                    const calendarIcs = this.documentGenerator
                        ? this.documentGenerator.generateCalendarIcs({
                              registration: paymentDetails,
                              event: eventRecord,
                          })
                        : undefined;

                    await this.mailService.sendBookingConfirmationEmail({
                        to: paymentDetails.email,
                        registration: paymentDetails,
                        event: eventRecord,
                        ticketPdf,
                        receiptPdf,
                        calendarIcs,
                    });
                } catch {
                    // Never roll back a confirmed payment due to email/PDF delivery issues
                }
            }

            return { message: 'Payment confirmed successfully', paymentDetails };
        });
    }
}
