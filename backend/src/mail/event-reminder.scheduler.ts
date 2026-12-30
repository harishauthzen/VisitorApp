import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull, Repository } from 'typeorm';
import { EventRegistration } from '../events/event-registration.entity.js';
import { MailService } from './mail.service.js';
import { DocumentGeneratorService } from './document-generator.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';

const REMINDER_POLL_INTERVAL_MS = 15 * 60 * 1000;

function resolveRegistrationStartTime(reg: EventRegistration): Date | null {
  const dateStr = reg.selectedDate ? String(reg.selectedDate).trim().slice(0, 10) : '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr) && reg.slotStartTimeSnapshot) {
    const [h = '09', m = '00'] = String(reg.slotStartTimeSnapshot).split(':');
    const candidate = new Date(`${dateStr}T${h.padStart(2, '0')}:${m.padStart(2, '0')}:00Z`);
    if (!Number.isNaN(candidate.getTime())) return candidate;
  }
  if (reg.event?.startDate) {
    const evStart = new Date(reg.event.startDate);
    if (!Number.isNaN(evStart.getTime())) return evStart;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const fallback = new Date(`${dateStr}T09:00:00Z`);
    if (!Number.isNaN(fallback.getTime())) return fallback;
  }
  return null;
}

@Injectable()
export class EventReminderScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventReminderScheduler.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    @InjectRepository(EventRegistration)
    private readonly registrationRepository: Repository<EventRegistration>,
    private readonly mailService: MailService,
    private readonly documentGenerator: DocumentGeneratorService,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) {}

  onModuleInit() {
    if (
      process.env.NODE_ENV === 'test' ||
      String(process.env.ENABLE_REMINDER_SCHEDULER || 'true').toLowerCase() === 'false'
    ) {
      return;
    }

    this.timer = setInterval(() => {
      void this.processDueReminders();
    }, REMINDER_POLL_INTERVAL_MS);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async processDueReminders(now = new Date()): Promise<{ sent24h: number; sent2h: number }> {
    if (this.running) return { sent24h: 0, sent2h: 0 };
    this.running = true;

    let sent24h = 0;
    let sent2h = 0;

    try {
      const candidates = await this.registrationRepository.find({
        where: [
          { status: 'confirmed', reminder24hSentAt: IsNull() },
          { status: 'confirmed', reminder2hSentAt: IsNull() },
        ],
        relations: { event: true, pass: true },
        take: 250,
      });

      const nowMs = now.getTime();
      const H24_MAX = 24.5 * 60 * 60 * 1000;
      const H24_MIN = 3 * 60 * 60 * 1000;
      const H2_MAX = 2.5 * 60 * 60 * 1000;
      const H2_MIN = 10 * 60 * 1000;

      for (const reg of candidates) {
        if (!reg.event || reg.deletedAt) continue;
        const startDt = resolveRegistrationStartTime(reg);
        if (!startDt) continue;

        const diffMs = startDt.getTime() - nowMs;
        if (diffMs <= 0 || diffMs > H24_MAX) continue;

        const regRef = reg.publicId || `#${reg.id}`;
        const eventName = reg.event.name || reg.eventNameSnapshot || 'your event';

        // 24-hour reminder window
        if (!reg.reminder24hSentAt && diffMs <= H24_MAX && diffMs > H24_MIN) {
          const ics = this.documentGenerator.generateCalendarIcs({
            registration: reg,
            event: reg.event,
            pass: reg.pass,
          });
          if (reg.email) {
            await this.mailService.sendEventReminderEmail({
              to: reg.email,
              registration: reg,
              event: reg.event,
              pass: reg.pass,
              windowLabel: '24 hours',
              calendarIcs: ics,
            });
          }
          await this.notificationsService?.notifyUser(reg.userId, {
            type: 'event_reminder_24h',
            category: 'booking',
            severity: 'info',
            title: `Tomorrow: ${eventName}`,
            message: `Your event starts in about 24 hours. Keep your QR pass (${regRef}) ready for entry.`,
            actionUrl: `/registrations/${regRef}`,
            entityRef: regRef,
          });
          reg.reminder24hSentAt = now;
          await this.registrationRepository.save(reg);
          sent24h += 1;
          continue;
        }

        // 2-hour reminder window
        if (!reg.reminder2hSentAt && diffMs <= H2_MAX && diffMs > H2_MIN) {
          if (reg.email) {
            await this.mailService.sendEventReminderEmail({
              to: reg.email,
              registration: reg,
              event: reg.event,
              pass: reg.pass,
              windowLabel: '2 hours',
            });
          }
          await this.notificationsService?.notifyUser(reg.userId, {
            type: 'event_reminder_2h',
            category: 'booking',
            severity: 'info',
            title: `Starting soon: ${eventName}`,
            message: `Doors open in about 2 hours. Open your QR pass (${regRef}) before reaching the gate.`,
            actionUrl: `/registrations/${regRef}`,
            entityRef: regRef,
          });
          reg.reminder2hSentAt = now;
          await this.registrationRepository.save(reg);
          sent2h += 1;
        }
      }
    } catch (error: any) {
      this.logger.warn(`Reminder scheduler cycle error: ${error?.message || error}`);
    } finally {
      this.running = false;
    }

    return { sent24h, sent2h };
  }
}
