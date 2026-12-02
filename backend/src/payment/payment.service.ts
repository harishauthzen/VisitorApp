import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    NotFoundException,
    UnauthorizedException,
} from '@nestjs/common';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { InjectRepository } from '@nestjs/typeorm';
import { EventRegistration } from '../events/event-registration.entity.js';
import { Repository } from 'typeorm';
import { EventService } from '../events/event.service.js';

@Injectable()
export class PaymentService {

    constructor(
        @InjectRepository(EventRegistration)
        private readonly registrationRepository: Repository<EventRegistration>,
        private readonly eventService: EventService,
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
            if (findPayment.holdExpiresAt && findPayment.holdExpiresAt <= new Date()) {
                throw new BadRequestException('The reservation hold expired. Please book again.');
            }

            findPayment.status = 'confirmed';
            const paymentDetails = await registrationRepository.save(findPayment);
            return { message: 'Payment confirmed successfully', paymentDetails };
        });
    }
}
