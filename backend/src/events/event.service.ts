import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { EntityManager, In, IsNull, LessThanOrEqual, Not, Repository } from 'typeorm';
import { CreateEventDto } from './dto/create-event.dto.js';
import { CreateEventPassDto } from './dto/create-event-pass.dto.js';
import { CreateRegistrationDto } from './dto/create-registration.dto.js';
import { CreateEventTimeSlotDto } from './dto/create-event-time-slot.dto.js';
import { EventEntity } from './event.entity.js';
import { EventPass } from './event-pass.entity.js';
import { EventRegistration } from './event-registration.entity.js';
import { EventTimeSlot } from './event-time-slot.entity.js';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { getFinalUnitPrice, getPriceIncreasePercent } from './pricing-policy.js';

@Injectable()
export class EventService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(EventService.name);
  private holdExpiryTimer?: NodeJS.Timeout;

  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(EventPass)
    private readonly passRepository: Repository<EventPass>,
    @InjectRepository(EventRegistration)
    private readonly registrationRepository: Repository<EventRegistration>,
    @InjectRepository(EventEntity)
    private readonly eventRepository: Repository<EventEntity>,
    @InjectRepository(EventTimeSlot)
    private readonly timeSlotRepository: Repository<EventTimeSlot>,
  ) { }

  onModuleInit(): void {
    this.holdExpiryTimer = setInterval(() => {
      void this.expirePendingRegistrations().catch((error: unknown) => {
        this.logger.error('Unable to expire pending registrations', error);
      });
    }, 30_000);
    this.holdExpiryTimer.unref();
    void this.expirePendingRegistrations().catch((error: unknown) => {
      this.logger.error('Unable to expire pending registrations', error);
    });
  }

  onModuleDestroy(): void {
    if (this.holdExpiryTimer) clearInterval(this.holdExpiryTimer);
  }

  async createEvent(dto: CreateEventDto): Promise<EventEntity> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const start = new Date(dto.startDate);
    const end = new Date(dto.endDate);

    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
      throw new BadRequestException('Start and end dates must be valid timestamps');
    }

    if (start < new Date()) {
      throw new BadRequestException('Start time should be greater than current time');
    }

    if (end <= start) {
      throw new BadRequestException('End time should be greater than start time');
    }

    const timeZone = this.validateTimeZone(dto.timeZone ?? 'UTC');
    const event = this.eventRepository.create({ ...dto, timeZone });
    event.isActive = end > new Date();

    return this.eventRepository.save(event);
  }

  async getEvents() {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.deactivateExpiredEvents();
    const allEvents = await this.eventRepository.find({ relations: { passes: true } as any });

    const events = allEvents.map((event) => ({
      id: event.id,
      name: event.name,
      description: event.description,
      location: event.location,
      startDate: event.startDate,
      endDate: event.endDate,
      timeZone: event.timeZone,
      isActive: event.isActive,
      timeSlotsEnabled: event.timeSlotsEnabled,
      dynamicPricingEnabled: event.dynamicPricingEnabled,
    }));

    return events;
  }

  async getAllDeletedEvents() {
    const allDeletedEvents = await this.eventRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      relations: {
        passes: true,
      },
      order: {
        deletedAt: 'DESC',
      },
    });

    return allDeletedEvents.map((event) => ({
      id: event.id,
      name: event.name,
      description: event.description,
      location: event.location,
      startDate: event.startDate,
      endDate: event.endDate,
      isActive: event.isActive,
      deletedAt: event.deletedAt,
    }));
  }

  async getEventById(id: number) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.expirePendingRegistrations();
    await this.deactivateExpiredEvents();
    const event = await this.eventRepository.findOne({
      where: { id },
      relations: { passes: true, timeSlots: true } as any,
    });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    return {
      ...event,
      timeSlots: (event.timeSlots ?? []).map((timeSlot) => ({
        ...timeSlot,
        capacity: (event.passes ?? [])
          .filter((pass) => pass.isActive)
          .reduce((total, pass) => total + pass.totalSlots, 0),
      })),
      passes: (event.passes ?? []).map((pass) => {
        const priceIncreasePercent = event.dynamicPricingEnabled && !event.timeSlotsEnabled
          ? getPriceIncreasePercent(pass.totalSlots, pass.soldSlots)
          : 0;
        return {
          ...pass,
          priceIncreasePercent,
          currentPrice: getFinalUnitPrice(Number(pass.price), priceIncreasePercent),
        };
      }),
    };
  }

  async getEventTimeSlots(eventId: number, slotDate?: string, passId?: number) {
    await this.expirePendingRegistrations();
    const event = await this.eventRepository.findOne({
      where: { id: eventId },
      relations: { passes: true } as any,
    });
    if (!event) throw new NotFoundException('Event not found');
    if (!event.timeSlotsEnabled) return [];

    let pass: EventPass | undefined;
    if (passId !== undefined) {
      if (!Number.isInteger(passId) || passId < 1) {
        throw new BadRequestException('Pass ID must be a positive whole number');
      }
      const selectedPass = await this.passRepository.findOne({
        where: { id: passId, eventId },
      });
      if (!selectedPass) throw new NotFoundException('Pass not found for this event');
      if (!selectedPass.isActive) return [];
      pass = selectedPass;
    }

    const capacity = pass
      ? pass.totalSlots
      : (event.passes ?? [])
        .filter((eventPass) => eventPass.isActive)
        .reduce((total, eventPass) => total + eventPass.totalSlots, 0);
    const timeSlots = await this.timeSlotRepository.find({
      where: {
        eventId,
        isActive: true,
        ...(slotDate ? { slotDate } : {}),
      },
      order: { slotDate: 'ASC', startTime: 'ASC' },
    });

    const today = this.getDateTimeParts(new Date(), this.getEventTimeZone(event)).date;
    return Promise.all(timeSlots
      .filter((timeSlot) => timeSlot.slotDate >= today)
      .map(async (timeSlot) => {
        const bookedSlots = pass
          ? await this.getBookedSlotsForPassInTimeSlot(
            this.registrationRepository,
            timeSlot.id,
            pass.id,
          )
          : timeSlot.bookedSlots;
        return {
          ...timeSlot,
          capacity,
          bookedSlots,
          remainingCapacity: Math.max(0, capacity - bookedSlots),
          priceIncreasePercent: event.dynamicPricingEnabled
            ? getPriceIncreasePercent(capacity, bookedSlots)
            : 0,
        };
      }));
  }

  async createEventTimeSlot(eventId: number, dto: CreateEventTimeSlotDto) {
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const event = await eventRepository.findOne({
        where: { id: eventId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!event) throw new NotFoundException('Event not found');
      if (!event.timeSlotsEnabled) {
        throw new BadRequestException('Enable time-slot booking before adding slots');
      }

      const timeZone = this.resolveEventTimeZone(event, dto.timeZone);
      if (!event.timeZone) {
        event.timeZone = timeZone;
        await eventRepository.save(event);
      }
      this.validateSlotDate(event, dto.slotDate);
      this.validateSlotTimes(dto.startTime, dto.endTime);
      this.validateSlotWithinEventTimes(
        event,
        dto.slotDate,
        dto.startTime,
        dto.endTime,
      );
      await this.assertNoSlotOverlap(timeSlotRepository, eventId, dto, undefined);

      const timeSlot = timeSlotRepository.create({
        slotDate: dto.slotDate,
        startTime: dto.startTime,
        endTime: dto.endTime,
        eventId,
        isActive: true,
      });
      return timeSlotRepository.save(timeSlot);
    });
  }

  async updateEventTimeSlot(
    eventId: number,
    timeSlotId: number,
    dto: Partial<CreateEventTimeSlotDto> & { isActive?: boolean },
  ) {
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const event = await eventRepository.findOne({
        where: { id: eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      if (!event.timeSlotsEnabled) {
        throw new BadRequestException('Enable time-slot booking before managing slots');
      }

      const timeSlot = await timeSlotRepository.findOne({
        where: { id: timeSlotId, eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!timeSlot) throw new NotFoundException('Time slot not found');

      if (dto.isActive !== undefined) {
        if (
          dto.slotDate !== undefined
          || dto.startTime !== undefined
          || dto.endTime !== undefined
        ) {
          throw new BadRequestException(
            'Change a time slot schedule separately from enabling or disabling it',
          );
        }
        if (dto.isActive) {
          await this.assertNoSlotOverlap(
            timeSlotRepository,
            eventId,
            { ...timeSlot, isActive: true },
            timeSlotId,
          );
        }
        timeSlot.isActive = dto.isActive;
        return timeSlotRepository.save(timeSlot);
      }

      const next = { ...timeSlot, ...dto };
      if (timeSlot.bookedSlots > 0 && (
        next.slotDate !== timeSlot.slotDate
        || this.timeToSeconds(next.startTime) !== this.timeToSeconds(timeSlot.startTime)
        || this.timeToSeconds(next.endTime) !== this.timeToSeconds(timeSlot.endTime)
      )) {
        throw new BadRequestException(
          'A time slot with bookings cannot be moved or rescheduled',
        );
      }
      this.validateSlotDate(event, next.slotDate);
      this.validateSlotTimes(next.startTime, next.endTime);
      this.validateSlotWithinEventTimes(
        event,
        next.slotDate,
        next.startTime,
        next.endTime,
      );
      await this.assertNoSlotOverlap(timeSlotRepository, eventId, next, timeSlotId);
      Object.assign(timeSlot, {
        slotDate: dto.slotDate ?? timeSlot.slotDate,
        startTime: dto.startTime ?? timeSlot.startTime,
        endTime: dto.endTime ?? timeSlot.endTime,
        isActive: dto.isActive ?? timeSlot.isActive,
      });
      return timeSlotRepository.save(timeSlot);
    });
  }

  async deleteEventTimeSlot(eventId: number, timeSlotId: number) {
    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const registrationRepository = manager.getRepository(EventRegistration);
      const event = await eventRepository.findOne({
        where: { id: eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');

      const timeSlot = await timeSlotRepository.findOne({
        where: { id: timeSlotId, eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!timeSlot) throw new NotFoundException('Time slot not found');

      const activeReservations = await registrationRepository.count({
        where: {
          timeSlotId,
          status: In(['pending', 'confirmed']),
        },
      });
      if (activeReservations > 0 || timeSlot.bookedSlots > 0) {
        throw new BadRequestException(
          'A time slot with active reservations cannot be removed; disable it instead',
        );
      }

      await timeSlotRepository.remove(timeSlot);
      return { deleted: true as const };
    });
  }

  async createPass(eventId: number, dto: CreateEventPassDto): Promise<EventPass> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const event = await this.eventRepository.findOne({ where: { id: eventId } });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const pass = this.passRepository.create({
      ...dto,
      event,
      eventId,
    });

    return this.passRepository.save(pass);
  }

  async deleteEvent(id: number): Promise<{ deleted: true }> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const result = await this.eventRepository.delete(id);

    if (result.affected === 0) {
      throw new NotFoundException('Event not found');
    }

    return { deleted: true };
  }

  async updateEvent(id: number, dto: Partial<CreateEventDto>): Promise<EventEntity> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const event = await this.eventRepository.findOne({ where: { id } });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    if (event.timeSlotsEnabled && dto.timeSlotsEnabled === false) {
      const activeTimedRegistrations = await this.registrationRepository.count({
        where: {
          eventId: id,
          timeSlotId: Not(IsNull()),
          status: In(['pending', 'confirmed']),
        },
      });
      const slotsWithBookings = this.timeSlotRepository
        ? await this.timeSlotRepository.find({ where: { eventId: id } })
        : [];
      if (activeTimedRegistrations > 0 || slotsWithBookings.some((slot) => slot.bookedSlots > 0)) {
        throw new BadRequestException(
          'Time-slot booking cannot be disabled while active reservations exist; disable individual slots instead',
        );
      }
    }

    const timeZone = dto.timeZone === undefined
      ? undefined
      : this.validateTimeZone(dto.timeZone);
    Object.assign(event, dto);
    if (timeZone !== undefined) event.timeZone = timeZone;

    if (dto.startDate !== undefined || dto.endDate !== undefined) {
      const start = new Date(event.startDate);
      const end = new Date(event.endDate);

      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
        throw new BadRequestException('Start and end dates must be valid timestamps');
      }

      if (end <= start) {
        throw new BadRequestException('End time must be after start time');
      }

      if (this.timeSlotRepository) {
        const activeTimeSlots = await this.timeSlotRepository.find({
          where: { eventId: id, isActive: true },
        });
        for (const timeSlot of activeTimeSlots) {
          this.validateSlotDate(event, timeSlot.slotDate, true);
          this.validateSlotWithinEventTimes(
            event,
            timeSlot.slotDate,
            timeSlot.startTime,
            timeSlot.endTime,
          );
        }
      }

      event.isActive = end > new Date();
    }

    return this.eventRepository.save(event);
  }

  async getPasses(eventId: number): Promise<EventPass[]> {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    const event = await this.eventRepository.findOne({ where: { id: eventId } });

    if (!event) {
      throw new NotFoundException('Event not found');
    }

    const passes = await this.passRepository.find({ where: { eventId } });
    return passes;
  }

  async getDeletedPasses() {
    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      relations: {
        event: true,
      },
      order: {
        deletedAt: 'DESC',
      },
    });

    return deletedPasses.map((pass) => ({
      id: pass.id,
      name: pass.name,
      description: pass.description,
      price: pass.price,
      totalSlots: pass.totalSlots,
      soldSlots: pass.soldSlots,
      eventId: pass.eventId,
      eventName: pass.event?.name ?? 'Deleted event',
      deletedAt: pass.deletedAt,
      deletedWithEvent: pass.deletedWithEvent,
      deletionType: pass.deletedWithEvent
        ? 'event'
        : 'individual',
    }));
  }

  async updatePass(eventId: number, passId: number, dto: Partial<CreateEventPassDto>): Promise<EventPass> {
    const pass = await this.passRepository.findOne({
      where: { id: passId, eventId },
      relations: { event: true } as any,
    });

    if (!pass) {
      throw new NotFoundException('Pass not found for this event');
    }

    Object.assign(pass, dto);
    return this.passRepository.save(pass);
  }

  async deletePass(eventId: number, passId: number): Promise<{ deleted: true }> {
    const result = await this.passRepository.delete({ id: passId, eventId });

    if (result.affected === 0) {
      throw new NotFoundException('Pass not found for this event');
    }

    return { deleted: true };
  }

  async findRegistrationsByEvent(eventId: number) {
    const registrationData = await this.registrationRepository.find({
      where: { eventId },
      relations: { event: true, pass: true, timeSlot: true } as any,
      order: { createdAt: 'DESC' },
    });

    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: { deletedAt: Not(IsNull()) },
    });
    const deletedPassById = new Map(
      deletedPasses.map((pass) => [pass.id, pass]),
    );

    // const event = registrationData.map((registration) => ({
    //   attendeeName: registration.attendeeName,
    //   email: registration.email,
    //   phone: registration.phone,
    //   quantity: registration.quantity,
    //   status: registration.status,
    //   pass: {
    //     name: registration.pass.name,
    //   }
    // }));

    return registrationData.map((registration) => ({
      id: registration.id,
      attendeeName: registration.attendeeName,
      email: registration.email,
      phone: registration.phone,
      quantity: registration.quantity,
      status: registration.status,
      createdAt: registration.createdAt,
      selectedDate: registration.selectedDate,
      slotStartTime: registration.slotStartTimeSnapshot,
      slotEndTime: registration.slotEndTimeSnapshot,
      holdExpiresAt: registration.holdExpiresAt,
      amount: registration.amount,
      basePriceSnapshot: registration.basePriceSnapshot,
      priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
      passName:
        (registration.passNameSnapshot &&
          registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : undefined) ??
        (registration.pass?.name !== 'Deleted pass'
          ? registration.pass?.name
          : undefined) ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.name
          : undefined) ??
        'Deleted pass',
      passPrice:
        registration.passPriceSnapshot ??
        registration.pass?.price ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.price
          : undefined),
      eventNameSnapshot: registration.eventNameSnapshot,
      passNameSnapshot: registration.passNameSnapshot,
      passPriceSnapshot: registration.passPriceSnapshot,
      event: registration.event
        ? {
          id: registration.event.id,
          name: registration.eventNameSnapshot ??
            registration.event?.name ??
            'Deleted event',
        }
        : {
          id: null,
          name: registration.eventNameSnapshot ?? 'Deleted event',
        },
      pass: registration.pass
        ? {
          id: registration.pass.id,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            registration.pass?.name ??
            (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            registration.pass.price ??
            (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
        }
        : {
          id: null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
        },
    }));

  }

  async getAdminDashboardSummary() {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.deactivateExpiredEvents();
    const [events, passCount, soldSlots, registrationCount, revenue] = await Promise.all([
      this.eventRepository.find({ relations: { passes: true } as any }),
      this.passRepository.count(),
      this.passRepository
        .createQueryBuilder('pass')
        .select('SUM(pass.soldSlots)', 'totalSoldSlots')
        .getRawOne(),
      this.registrationRepository.count(),
      this.registrationRepository
        .createQueryBuilder('registration')
        .select('SUM(registration.amount)', 'totalRevenue')
        .where('registration.status = :status', { status: 'confirmed' })
        .getRawOne(),
    ]);

    const totalEventRevenue = Number(revenue?.totalRevenue ?? 0);
    const totalSoldSlots = Number(soldSlots?.totalSoldSlots ?? 0);

    return {
      totalEvents: events.length,
      totalPasses: passCount,
      totalSoldSlots,
      totalRegistrations: registrationCount,
      totalRevenue: totalEventRevenue,
      upcomingEvents: events.filter((event) => new Date(event.startDate) > new Date()).length,
      activeEvents: events.filter((event) => event.isActive).length,
    };
  }

  async createRegistration(
    dto: CreateRegistrationDto & { eventId: number },
    userId: number,
  ): Promise<EventRegistration> {
    if (!userId) {
      throw new BadRequestException('User ID is required for registration');
    }
    if (!Number.isInteger(dto.quantity) || dto.quantity < 1) {
      throw new BadRequestException('Quantity must be at least 1');
    }

    await this.expirePendingRegistrations();

    return this.dataSource.transaction(async (manager) => {
      const eventRepository = manager.getRepository(EventEntity);
      const passRepository = manager.getRepository(EventPass);
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const registrationRepository = manager.getRepository(EventRegistration);

      const event = await eventRepository.findOne({
        where: { id: dto.eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      if (!event.isActive) {
        throw new BadRequestException('Event is not active for registration');
      }

      if (typeof dto.selectedDate !== 'string') {
        throw new BadRequestException('Selected registration date must be valid');
      }
      const selectedDate = new Date(dto.selectedDate);
      if (Number.isNaN(selectedDate.getTime())) {
        throw new BadRequestException('Selected registration date must be valid');
      }

      const selectedDatePart = dto.selectedDate.slice(0, 10);
      const timeZone = this.getEventTimeZone(event);
      const eventStartPart = this.getDateTimeParts(event.startDate, timeZone).date;
      const eventEndPart = this.getDateTimeParts(event.endDate, timeZone).date;
      if (selectedDatePart < eventStartPart || selectedDatePart > eventEndPart) {
        throw new BadRequestException(
          'Selected registration date must be between the event start and end date',
        );
      }

      let timeSlot: EventTimeSlot | null = null;
      let bookedSlotsForPass = 0;
      let pass: EventPass | null = null;
      if (event.timeSlotsEnabled) {
        if (
          typeof dto.timeSlotId !== 'number'
          || !Number.isInteger(dto.timeSlotId)
          || dto.timeSlotId < 1
        ) {
          throw new BadRequestException('Choose an available time slot');
        }
        this.validateSlotDate(event, selectedDatePart);
        timeSlot = await timeSlotRepository.findOne({
          where: {
            id: dto.timeSlotId,
            eventId: event.id,
            isActive: true,
          },
          lock: { mode: 'pessimistic_write' },
        });
        if (!timeSlot || timeSlot.slotDate !== selectedDatePart) {
          throw new BadRequestException('The selected time slot is not available for this date');
        }
        this.validateSlotWithinEventTimes(
          event,
          timeSlot.slotDate,
          timeSlot.startTime,
          timeSlot.endTime,
        );
        pass = await passRepository.findOne({
          where: { id: dto.passId, eventId: event.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pass) throw new NotFoundException('Pass not found for this event');
        if (!pass.isActive) {
          throw new BadRequestException('This pass is not available for registration');
        }
        bookedSlotsForPass = await this.getBookedSlotsForPassInTimeSlot(
          registrationRepository,
          timeSlot.id,
          pass.id,
        );
        if (pass.totalSlots - bookedSlotsForPass < dto.quantity) {
          throw new BadRequestException('Not enough places remain in the selected time slot');
        }
      } else if (dto.timeSlotId !== undefined && dto.timeSlotId !== null) {
        throw new BadRequestException('This event does not use time-slot booking');
      }

      if (!pass) {
        pass = await passRepository.findOne({
          where: { id: dto.passId, eventId: event.id },
          lock: { mode: 'pessimistic_write' },
        });
        if (!pass) throw new NotFoundException('Pass not found for this event');
        if (!pass.isActive) {
          throw new BadRequestException('This pass is not available for registration');
        }
      }

      const remainingPassSlots = pass.totalSlots - pass.soldSlots;
      if (!timeSlot && dto.quantity > remainingPassSlots) {
        throw new BadRequestException(
          `Only ${Math.max(0, remainingPassSlots)} slots left for ${pass.name}`,
        );
      }

      const basePrice = Number(pass.price);
      const priceIncreasePercent = event.dynamicPricingEnabled
        ? getPriceIncreasePercent(
          pass.totalSlots,
          timeSlot ? bookedSlotsForPass : pass.soldSlots,
        )
        : 0;
      const unitPrice = getFinalUnitPrice(basePrice, priceIncreasePercent);

      pass.soldSlots += dto.quantity;
      await passRepository.save(pass);
      if (timeSlot) {
        timeSlot.bookedSlots += dto.quantity;
        await timeSlotRepository.save(timeSlot);
      }

      const holdExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
      const registration = registrationRepository.create({
        ...dto,
        userId,
        amount: unitPrice * dto.quantity,
        status: 'pending',
        holdExpiresAt,
        eventId: event.id,
        event,
        passId: pass.id,
        pass,
        timeSlotId: timeSlot?.id ?? null,
        timeSlot,
        slotStartTimeSnapshot: timeSlot?.startTime ?? null,
        slotEndTimeSnapshot: timeSlot?.endTime ?? null,
        eventNameSnapshot: event.name,
        passNameSnapshot: pass.name,
        passPriceSnapshot: String(unitPrice),
        basePriceSnapshot: String(basePrice),
        priceIncreasePercentSnapshot: priceIncreasePercent,
        qrToken: randomUUID(),
      });

      return registrationRepository.save(registration);
    });
  }

  async cancelPendingRegistration(registrationId: number, userId: number) {
    return this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const registration = await registrationRepository.findOne({
        where: { id: registrationId, userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!registration) throw new NotFoundException('Registration not found');
      if (registration.status !== 'pending') {
        throw new BadRequestException('Only pending registrations can be cancelled');
      }

      registration.status = 'cancelled';
      const saved = await registrationRepository.save(registration);
      await this.releaseRegistrationInventory(manager, registration);
      return saved;
    });
  }

  async expirePendingRegistrations(): Promise<number> {
    return this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const expired = await registrationRepository.find({
        where: [
          { status: 'pending', holdExpiresAt: LessThanOrEqual(new Date()) },
          { status: 'pending', holdExpiresAt: IsNull() },
        ],
        lock: { mode: 'pessimistic_write' },
        order: { id: 'ASC' },
      });

      expired.sort((left, right) =>
        (left.timeSlotId ?? 0) - (right.timeSlotId ?? 0)
        || (left.passId ?? 0) - (right.passId ?? 0)
        || left.id - right.id,
      );
      for (const registration of expired) {
        registration.status = 'cancelled';
        await registrationRepository.save(registration);
        await this.releaseRegistrationInventory(manager, registration);
      }
      return expired.length;
    });
  }

  async getAllRegistrations() {
    const registrations = await this.registrationRepository.find({
      relations: { event: true, pass: true, timeSlot: true } as any,
      order: { createdAt: 'DESC' },
    });

    const deletedPasses = await this.passRepository.find({
      withDeleted: true,
      where: { deletedAt: Not(IsNull()) },
    });
    const deletedPassById = new Map(
      deletedPasses.map((pass) => [pass.id, pass]),
    );

    const registrationData = registrations.map((registration) => ({
      id: registration.id,
      attendeeName: registration.attendeeName,
      email: registration.email,
      quantity: registration.quantity,
      selectedDate: registration.selectedDate,
      slotStartTime: registration.slotStartTimeSnapshot,
      slotEndTime: registration.slotEndTimeSnapshot,
      holdExpiresAt: registration.holdExpiresAt,
      createdAt: registration.createdAt,
      amount: registration.amount,
      basePriceSnapshot: registration.basePriceSnapshot,
      priceIncreasePercentSnapshot: registration.priceIncreasePercentSnapshot,
      passName:
        (registration.passNameSnapshot &&
          registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : undefined) ??
        (registration.pass?.name !== 'Deleted pass'
          ? registration.pass?.name
          : undefined) ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.name
          : undefined) ??
        'Deleted pass',
      passPrice:
        registration.passPriceSnapshot ??
        registration.pass?.price ??
        (registration.passId
          ? deletedPassById.get(registration.passId)?.price
          : undefined),
      eventNameSnapshot: registration.eventNameSnapshot,
      passNameSnapshot: registration.passNameSnapshot,
      passPriceSnapshot: registration.passPriceSnapshot,
      event: {
        name: registration.eventNameSnapshot ??
          registration.event?.name ??
          'Deleted event',
      },
      pass: {
        name: (registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : null) ??
          registration.pass?.name ??
          (registration.passId ? deletedPassById.get(registration.passId)?.name : undefined) ??
          'Deleted pass',
        price: registration.passPriceSnapshot ??
          registration.pass?.price ??
          (registration.passId ? deletedPassById.get(registration.passId)?.price : undefined),
      },
      status: registration.status,
    }));

    return registrationData;
  }

  async getAllDeletedRegistrations() {
    const registrations = await this.registrationRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      relations: {
        event: true,
        pass: true,
      },
      order: {
        deletedAt: 'DESC',
      },
    });

    return registrations.map((registration) => ({
      id: registration.id,
      attendeeName: registration.attendeeName,
      eventName:
        registration.eventNameSnapshot ??
        registration.event?.name ??
        'Deleted event',
      passName:
        (registration.passNameSnapshot !== 'Deleted pass'
          ? registration.passNameSnapshot
          : null) ??
        registration.pass?.name ??
        'Deleted pass',
      passPrice:
        registration.passPriceSnapshot ??
        registration.pass?.price,
      amount: registration.amount,
      quantity: registration.quantity,
      deletedAt: registration.deletedAt,
    }));
  }

  async verifyQr(qrToken: string, userId: number) {
    if (!qrToken) {
      throw new BadRequestException(
        'QR token is required',
      );
    }

    const registration = await this.registrationRepository.findOne({
      where: {
        qrToken,
      },
      relations: {
        event: true,
        pass: true,
      },
    });

    if (!registration) {
      throw new NotFoundException(
        'Invalid QR code',
      );
    }

    if (registration.status !== 'confirmed') {
      throw new BadRequestException('Registration is not confirmed');
    }

    const selectedDate = new Date(registration.selectedDate);
    const today = new Date();

    today.setHours(0, 0, 0, 0);

    if (selectedDate < today) {
      throw new NotFoundException('Pass expired');
    }

    if (registration.isCheckedIn) {

      registration.scanCount = (registration.scanCount ?? 0) + 1;
      await this.registrationRepository.save(registration);

      return {
        valid: false,
        repeated: true,
        attendeeName: registration.attendeeName,
        event: registration.event?.name ??
          registration.eventNameSnapshot ??
          'Deleted event',
        pass: registration.pass?.name ??
          registration.passNameSnapshot ??
          'Deleted pass',
        quantity: registration.quantity,
        selectedDate: registration.selectedDate,
        scanCount: registration.scanCount,
        status: registration.status,
      }
    }

    registration.isCheckedIn = true;
    registration.scanCount = (registration.scanCount ?? 0) + 1;
    await this.registrationRepository.save(registration);

    return {
      valid: true,
      attendeeName: registration.attendeeName,
      event: registration.event?.name ??
        registration.eventNameSnapshot ??
        'Deleted event',
      pass: registration.pass?.name ??
        registration.passNameSnapshot ??
        'Deleted pass',
      quantity: registration.quantity,
      selectedDate: registration.selectedDate,
      scanCount: registration.scanCount,
      status: registration.status
    };
  }

  async scanCount() {
    const registrations = await this.registrationRepository.find({});

    if (!registrations || registrations.length === 0) {
      throw new NotFoundException('No registrations found');
    }

    const totalScanCount = registrations.reduce(
      (total, registration) => total + (registration.scanCount ?? 0),
      0
    )

    return {
      totalScanCount
    }

  }

  async getRegistrationById(id: number) {
    const registration = await this.registrationRepository.findOne({
      where: { id },
      relations: { event: true, pass: true, timeSlot: true } as any,
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }
    return {
      ...registration,
      slotStartTime: registration.slotStartTimeSnapshot,
      slotEndTime: registration.slotEndTimeSnapshot,
      event: registration.event
        ? {
          id: registration.event.id,
          name: registration.eventNameSnapshot ??
            registration.event.name ??
            'Deleted event',
          location: registration.event.location,
          startDate: registration.event.startDate,
          endDate: registration.event.endDate,
        }
        : {
          id: null,
          name: registration.eventNameSnapshot ?? 'Deleted event',
        },
      pass: registration.pass
        ? {
          id: registration.pass.id,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ??
            registration.pass.name ??
            'Deleted pass',
          price: registration.passPriceSnapshot ??
            registration.pass.price,
        }
        : {
          id: null,
          name: (registration.passNameSnapshot !== 'Deleted pass'
            ? registration.passNameSnapshot
            : null) ?? 'Deleted pass',
          price: registration.passPriceSnapshot,
        },
    };
  }

  async softDeleteEvent(id: number): Promise<{ deleted: true }> {
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);

      const event = await eventRepo.findOne({
        where: { id },
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }

      const activePasses = await passRepo.find({
        where: { eventId: id },
      });

      const registrationRepo = manager.getRepository(EventRegistration);
      const registrations = await registrationRepo.find({
        where: { eventId: id },
        withDeleted: true,
      });
      const passById = new Map(activePasses.map((pass) => [pass.id, pass]));

      for (const registration of registrations) {
        if (!registration.eventNameSnapshot || registration.eventNameSnapshot === 'Deleted event') {
          registration.eventNameSnapshot = event.name;
        }
        const pass = registration.passId
          ? passById.get(registration.passId)
          : undefined;
        if (pass) {
          if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
            registration.passNameSnapshot = pass.name;
          }
          registration.passPriceSnapshot ??= String(pass.price);
        }
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      for (const pass of activePasses) {
        pass.deletedWithEvent = true;
      }

      if (activePasses.length > 0) {
        await passRepo.save(activePasses);

        for (const pass of activePasses) {
          await passRepo.softDelete(pass.id);
        }
      }

      await eventRepo.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restoreEvent(id: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);

      const event = await eventRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }

      if (!event.deletedAt) {
        throw new BadRequestException('Event is not deleted');
      }

      await eventRepo.restore(id);

      const deletedPasses = await passRepo.find({
        where: {
          eventId: id,
          deletedWithEvent: true,
        },
        withDeleted: true,
      });

      for (const pass of deletedPasses) {
        await passRepo.restore(pass.id);
        await passRepo.update(pass.id, {
          deletedWithEvent: false,
        });
      }
    });
  }

  async permanentlyDeleteEvent(id: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const eventRepo = manager.getRepository(EventEntity);
      const passRepo = manager.getRepository(EventPass);
      const registrationRepo =
        manager.getRepository(EventRegistration);

      const event = await eventRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!event) {
        throw new NotFoundException('Event not found');
      }

      const passes = await passRepo.find({
        where: { eventId: id },
        withDeleted: true,
      });

      const passById = new Map(
        passes.map((pass) => [pass.id, pass]),
      );

      const registrations = await registrationRepo
        .createQueryBuilder('registration')
        .withDeleted()
        .where('registration.eventId = :id', { id })
        .orWhere('registration.passId IN (:...passIds)', {
          passIds: passes.length > 0
            ? passes.map((pass) => pass.id)
            : [-1],
        })
        .getMany();

      for (const registration of registrations) {
        if (!registration.eventNameSnapshot || registration.eventNameSnapshot === 'Deleted event') {
          registration.eventNameSnapshot = event.name;
        }

        const pass = registration.passId
          ? passById.get(registration.passId)
          : undefined;

        if (pass) {
          if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
            registration.passNameSnapshot = pass.name;
          }
          registration.passPriceSnapshot ??= String(pass.price);
        }

        registration.eventId = null;
        registration.event = null;
        registration.passId = null;
        registration.pass = null;
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      // The database CASCADE removes the event's passes.
      await eventRepo.delete(id);
    });
  }


  async softDeletePass(id: number): Promise<{ deleted: true }> {
    await this.dataSource.transaction(async (manager) => {
      const passRepo = manager.getRepository(EventPass);
      const registrationRepo = manager.getRepository(EventRegistration);
      const pass = await passRepo.findOne({
        where: { id },
      });

      if (!pass) {
        throw new NotFoundException('Pass not found');
      }

      const registrations = await registrationRepo.find({
        where: { passId: id },
        withDeleted: true,
      });

      for (const registration of registrations) {
        if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
          registration.passNameSnapshot = pass.name;
        }
        registration.passPriceSnapshot ??= String(pass.price);
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      await passRepo.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restorePass(id: number): Promise<void> {
    const pass = await this.passRepository.findOne({
      where: { id },
      withDeleted: true,
    });

    if (!pass) {
      throw new NotFoundException('Pass not found');
    }

    if (!pass.deletedAt) {
      throw new BadRequestException('Pass is not deleted');
    }

    const event = await this.eventRepository.findOne({
      where: { id: pass.eventId },
    });

    if (!event) {
      throw new BadRequestException(
        'Cannot restore pass because its event is deleted',
      );
    }

    await this.passRepository.restore(id);

    await this.passRepository.update(id, {
      deletedWithEvent: false,
    });
  }

  async permanentlyDeletePass(id: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const passRepo = manager.getRepository(EventPass);
      const registrationRepo =
        manager.getRepository(EventRegistration);

      const pass = await passRepo.findOne({
        where: { id },
        withDeleted: true,
      });

      if (!pass) {
        throw new NotFoundException('Pass not found');
      }

      const registrations = await registrationRepo.find({
        where: { passId: id },
        withDeleted: true,
      });

      for (const registration of registrations) {
        if (!registration.passNameSnapshot || registration.passNameSnapshot === 'Deleted pass') {
          registration.passNameSnapshot = pass.name;
        }
        registration.passPriceSnapshot ??= String(pass.price);
        registration.passId = null;
        registration.pass = null;
      }

      if (registrations.length > 0) {
        await registrationRepo.save(registrations);
      }

      await passRepo.delete(id);
    });
  }


  async softDeleteRegistration(id: number): Promise<{ deleted: true }> {
    await this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const registration = await registrationRepository.findOne({
        where: { id },
        lock: { mode: 'pessimistic_write' },
      });
      if (!registration) throw new NotFoundException('Registration not found');

      if (registration.status === 'pending') {
        registration.status = 'cancelled';
        await registrationRepository.save(registration);
        await this.releaseRegistrationInventory(manager, registration);
      }
      await registrationRepository.softDelete(id);
    });

    return {
      deleted: true
    }
  }

  async restoreRegistration(id: number): Promise<void> {
    const registration = await this.registrationRepository.findOne({
      where: { id },
      withDeleted: true,
    });

    if (!registration) {
      throw new NotFoundException('Registration not found');
    }

    if (!registration.deletedAt) {
      throw new BadRequestException('Registration is not deleted');
    }

    await this.registrationRepository.restore(id);
  }

  async permanentlyDeleteRegistration(id: number): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const registrationRepository = manager.getRepository(EventRegistration);
      const registration = await registrationRepository.findOne({
        where: { id },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });

      if (!registration) {
        throw new NotFoundException('Registration not found');
      }

      if (registration.status !== 'cancelled') {
        await this.releaseRegistrationInventory(manager, registration);
      }
      await registrationRepository.delete(id);
    });
  }

  private validateSlotDate(
    event: EventEntity,
    slotDate: string,
    allowPast = false,
  ): void {
    if (typeof slotDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(slotDate)) {
      throw new BadRequestException('Time slot date must be a valid calendar date');
    }
    const parsedDate = new Date(`${slotDate}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== slotDate
    ) {
      throw new BadRequestException('Time slot date must be a valid calendar date');
    }
    const timeZone = this.getEventTimeZone(event);
    const startPart = this.getDateTimeParts(event.startDate, timeZone).date;
    const endPart = this.getDateTimeParts(event.endDate, timeZone).date;
    const todayPart = this.getDateTimeParts(new Date(), timeZone).date;
    if (!allowPast && slotDate < todayPart) {
      throw new BadRequestException('Time slot date cannot be in the past');
    }
    if (slotDate < startPart || slotDate > endPart) {
      throw new BadRequestException('Time slot date must be within the event date range');
    }
  }

  private validateSlotTimes(startTime: string, endTime: string): void {
    const timePattern = /^([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/;
    if (
      typeof startTime !== 'string'
      || typeof endTime !== 'string'
      || !timePattern.test(startTime)
      || !timePattern.test(endTime)
    ) {
      throw new BadRequestException('Time slots must use valid 24-hour times');
    }
    if (this.timeToSeconds(endTime) <= this.timeToSeconds(startTime)) {
      throw new BadRequestException('Time slot end time must be later than its start time');
    }
  }

  private validateSlotWithinEventTimes(
    event: EventEntity,
    slotDate: string,
    startTime: string,
    endTime: string,
  ): void {
    const timeZone = this.getEventTimeZone(event);
    const eventStart = this.getDateTimeParts(event.startDate, timeZone);
    const eventEnd = this.getDateTimeParts(event.endDate, timeZone);

    if (
      slotDate === eventStart.date
      && this.timeToSeconds(startTime) < this.timeToSeconds(eventStart.time)
    ) {
      throw new BadRequestException(
        'Time slot cannot start before the event start time on the event start date',
      );
    }
    if (
      slotDate === eventEnd.date
      && this.timeToSeconds(endTime) > this.timeToSeconds(eventEnd.time)
    ) {
      throw new BadRequestException(
        'Time slot cannot end after the event end time on the event end date',
      );
    }
  }

  private async getBookedSlotsForPassInTimeSlot(
    registrationRepository: Repository<EventRegistration>,
    timeSlotId: number,
    passId: number,
  ): Promise<number> {
    const result = await registrationRepository
      .createQueryBuilder('registration')
      .withDeleted()
      .select('COALESCE(SUM(registration.quantity), 0)', 'bookedSlots')
      .where('registration.timeSlotId = :timeSlotId', { timeSlotId })
      .andWhere('registration.passId = :passId', { passId })
      .andWhere('registration.status IN (:...statuses)', {
        statuses: ['pending', 'confirmed'],
      })
      .getRawOne<{ bookedSlots: string | number }>();
    return Number(result?.bookedSlots ?? 0);
  }

  private getEventTimeZone(event: EventEntity): string {
    return this.validateTimeZone(event.timeZone || 'UTC');
  }

  private resolveEventTimeZone(event: EventEntity, requestedTimeZone?: string): string {
    const requested = requestedTimeZone === undefined
      ? undefined
      : this.validateTimeZone(requestedTimeZone);
    if (event.timeZone) {
      const current = this.validateTimeZone(event.timeZone);
      if (requested && requested !== current) {
        throw new BadRequestException('Use the event time zone when managing its time slots');
      }
      return current;
    }
    return requested ?? 'UTC';
  }

  private validateTimeZone(timeZone: string): string {
    if (typeof timeZone !== 'string' || !timeZone.trim()) {
      throw new BadRequestException('Event time zone must be a valid IANA time zone');
    }
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
    } catch {
      throw new BadRequestException('Event time zone must be a valid IANA time zone');
    }
    return timeZone;
  }

  private getDateTimeParts(value: Date | string, timeZone: string): {
    date: string;
    time: string;
  } {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) {
      throw new BadRequestException('Event date must be a valid timestamp');
    }
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
    return {
      date: `${values.year}-${values.month}-${values.day}`,
      time: `${values.hour}:${values.minute}:${values.second}`,
    };
  }

  private async assertNoSlotOverlap(
    timeSlotRepository: Repository<EventTimeSlot>,
    eventId: number,
    candidate: Pick<EventTimeSlot, 'slotDate' | 'startTime' | 'endTime'> & { isActive?: boolean },
    excludeId?: number,
  ): Promise<void> {
    if (candidate.isActive === false) return;
    const sameDaySlots = await timeSlotRepository.find({
      where: { eventId, slotDate: candidate.slotDate, isActive: true },
    });
    const candidateStart = this.timeToSeconds(candidate.startTime);
    const candidateEnd = this.timeToSeconds(candidate.endTime);
    const overlaps = sameDaySlots.some((slot) => {
      if (slot.id === excludeId) return false;
      return candidateStart < this.timeToSeconds(slot.endTime)
        && candidateEnd > this.timeToSeconds(slot.startTime);
    });
    if (overlaps) {
      throw new BadRequestException('Time slots for the same event cannot overlap');
    }
  }

  private timeToSeconds(value: string): number {
    const [hours, minutes, seconds = '0'] = value.split(':');
    return Number(hours) * 3600 + Number(minutes) * 60 + Number(seconds);
  }

  private async releaseRegistrationInventory(
    manager: EntityManager,
    registration: EventRegistration,
  ): Promise<void> {
    if (registration.timeSlotId) {
      const timeSlotRepository = manager.getRepository(EventTimeSlot);
      const timeSlot = await timeSlotRepository.findOne({
        where: { id: registration.timeSlotId },
        lock: { mode: 'pessimistic_write' },
      });
      if (timeSlot) {
        timeSlot.bookedSlots = Math.max(0, timeSlot.bookedSlots - registration.quantity);
        await timeSlotRepository.save(timeSlot);
      }
    }

    const passRepository = manager.getRepository(EventPass);
    if (registration.passId) {
      const pass = await passRepository.findOne({
        where: { id: registration.passId },
        withDeleted: true,
        lock: { mode: 'pessimistic_write' },
      });
      if (pass) {
        pass.soldSlots = Math.max(0, pass.soldSlots - registration.quantity);
        await passRepository.save(pass);
      }
    }
  }


  private async deactivateExpiredEvents(): Promise<void> {
    await this.eventRepository!.update(
      { endDate: LessThanOrEqual(new Date()), isActive: true },
      { isActive: false },
    );
  }
}
