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
import { QrScanHistory } from './qr-scan-history.entity.js';
import { randomUUID } from 'crypto';
import { DataSource } from 'typeorm';
import { getFinalUnitPrice, getPriceIncreasePercent } from './pricing-policy.js';
import {
  normalizeBookingMode,
  resolveEventState,
  VALID_BOOKING_MODES,
  type BookingMode,
} from './event-state.js';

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
    @InjectRepository(QrScanHistory)
    private readonly qrScanHistoryRepository?: Repository<QrScanHistory>,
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

  private parseOptionalTimestamp(
    value: string | Date | null | undefined,
    fieldLabel: string,
  ): Date | null | undefined {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    const parsed = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(parsed.getTime())) {
      throw new BadRequestException(`${fieldLabel} must be a valid timestamp`);
    }
    return parsed;
  }

  private validateBookingControls(options: {
    endDate: Date;
    bookingStartDate: Date | null;
    bookingEndDate: Date | null;
    bookingMode?: BookingMode;
  }): void {
    const { endDate, bookingStartDate, bookingEndDate, bookingMode } = options;

    if (bookingMode !== undefined && !VALID_BOOKING_MODES.includes(bookingMode)) {
      throw new BadRequestException('Booking mode must be auto, open, or closed');
    }

    if (bookingStartDate && bookingStartDate >= endDate) {
      throw new BadRequestException(
        'Booking open time must be before the event end time',
      );
    }

    if (bookingEndDate && bookingEndDate > endDate) {
      throw new BadRequestException(
        'Booking close time cannot be after the event end time',
      );
    }

    if (bookingStartDate && bookingEndDate && bookingEndDate <= bookingStartDate) {
      throw new BadRequestException(
        'Booking close time must be after the booking open time',
      );
    }
  }

  private serializeEventSummary(event: EventEntity, now: Date = new Date()) {
    const state = resolveEventState(event, now);
    return {
      id: event.id,
      name: event.name,
      description: event.description,
      location: event.location,
      startDate: event.startDate,
      endDate: event.endDate,
      bookingStartDate: state.bookingStartDate,
      bookingEndDate: state.bookingEndDate,
      bookingMode: state.bookingMode,
      isPublished: state.isPublished,
      timeZone: event.timeZone,
      isActive: event.isActive,
      eventPhase: state.eventPhase,
      bookingState: state.bookingState,
      canBook: state.canBook,
      bookingMessage: state.bookingMessage,
      isSoldOut: state.isSoldOut,
      timeSlotsEnabled: event.timeSlotsEnabled,
      dynamicPricingEnabled: event.dynamicPricingEnabled,
    };
  }

  async createEvent(dto: CreateEventDto) {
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

    const bookingStartDate =
      this.parseOptionalTimestamp(dto.bookingStartDate, 'Booking open time') ?? null;
    const bookingEndDate =
      this.parseOptionalTimestamp(dto.bookingEndDate, 'Booking close time') ?? null;
    const bookingMode = dto.bookingMode ?? 'auto';
    const isPublished = dto.isPublished ?? true;

    this.validateBookingControls({
      endDate: end,
      bookingStartDate,
      bookingEndDate,
      bookingMode,
    });

    const timeZone = this.validateTimeZone(dto.timeZone ?? 'UTC');
    const event = this.eventRepository.create({
      ...dto,
      bookingStartDate,
      bookingEndDate,
      bookingMode: normalizeBookingMode(bookingMode),
      isPublished,
      timeZone,
    });
    event.isActive = end > new Date();

    const saved = await this.eventRepository.save(event);
    return {
      ...saved,
      ...resolveEventState(saved),
    };
  }

  async getEvents(options: { includeUnpublished?: boolean } = {}) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.deactivateExpiredEvents();
    const allEvents = await this.eventRepository.find({
      relations: { passes: true, timeSlots: true } as any,
    });

    const now = new Date();
    const visibleEvents = options.includeUnpublished
      ? allEvents
      : allEvents.filter((event) => event.isPublished !== false);

    return visibleEvents.map((event) => this.serializeEventSummary(event, now));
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

  async getEventById(id: number, options: { includeUnpublished?: boolean } = {}) {
    if (!this.eventRepository) {
      throw new Error('Event repository is not configured');
    }

    await this.expirePendingRegistrations();
    await this.deactivateExpiredEvents();
    const event = await this.eventRepository.findOne({
      where: { id },
      relations: { passes: true, timeSlots: true } as any,
    });

    if (!event || (!options.includeUnpublished && event.isPublished === false)) {
      throw new NotFoundException('Event not found');
    }

    const state = resolveEventState(event);

    return {
      ...event,
      ...state,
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

    const now = new Date();
    const timeZone = this.getEventTimeZone(event);
    return Promise.all(timeSlots
      .filter((timeSlot) => !this.isTimeSlotEnded(timeSlot.slotDate, timeSlot.endTime, timeZone, now))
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
      this.validateSlotNotInPast(event, dto.slotDate, dto.endTime);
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
          this.validateSlotDate(event, timeSlot.slotDate);
          this.validateSlotNotInPast(event, timeSlot.slotDate, timeSlot.endTime);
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
      this.validateSlotNotInPast(event, next.slotDate, next.endTime);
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
    const nextBookingStartDate = this.parseOptionalTimestamp(
      dto.bookingStartDate,
      'Booking open time',
    );
    const nextBookingEndDate = this.parseOptionalTimestamp(
      dto.bookingEndDate,
      'Booking close time',
    );
    const {
      bookingStartDate: _rawBookingStartDate,
      bookingEndDate: _rawBookingEndDate,
      bookingMode: rawBookingMode,
      isPublished: rawIsPublished,
      ...restDto
    } = dto;

    Object.assign(event, restDto);
    if (timeZone !== undefined) event.timeZone = timeZone;
    if (nextBookingStartDate !== undefined) event.bookingStartDate = nextBookingStartDate;
    if (nextBookingEndDate !== undefined) event.bookingEndDate = nextBookingEndDate;
    if (rawBookingMode !== undefined) event.bookingMode = rawBookingMode;
    if (rawIsPublished !== undefined) event.isPublished = rawIsPublished;

    const start = new Date(event.startDate);
    const end = new Date(event.endDate);

    if (dto.startDate !== undefined || dto.endDate !== undefined) {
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

    if (
      dto.startDate !== undefined ||
      dto.endDate !== undefined ||
      nextBookingStartDate !== undefined ||
      nextBookingEndDate !== undefined ||
      rawBookingMode !== undefined
    ) {
      this.validateBookingControls({
        endDate: end,
        bookingStartDate: event.bookingStartDate ? new Date(event.bookingStartDate) : null,
        bookingEndDate: event.bookingEndDate ? new Date(event.bookingEndDate) : null,
        bookingMode: rawBookingMode,
      });
    }

    const saved = await this.eventRepository.save(event);
    return {
      ...saved,
      ...resolveEventState(saved),
    };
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

    if (
      dto.totalSlots !== undefined
      && !pass.event?.timeSlotsEnabled
      && Number(dto.totalSlots) < Number(pass.soldSlots || 0)
    ) {
      throw new BadRequestException(
        `Total slots cannot be less than already sold slots (${pass.soldSlots})`,
      );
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
      this.eventRepository.find({ relations: { passes: true, timeSlots: true } as any }),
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
    const now = new Date();
    const resolvedStates = events.map((event) => resolveEventState(event, now));

    return {
      totalEvents: events.length,
      totalPasses: passCount,
      totalSoldSlots,
      totalRegistrations: registrationCount,
      totalRevenue: totalEventRevenue,
      upcomingEvents: resolvedStates.filter(
        (state) => state.bookingState === 'upcoming',
      ).length,
      scheduledUpcomingEvents: resolvedStates.filter(
        (state) => state.eventPhase === 'upcoming' && state.isPublished,
      ).length,
      activeEvents: resolvedStates.filter(
        (state) => state.bookingState === 'active',
      ).length,
      ongoingEvents: resolvedStates.filter(
        (state) => state.eventPhase === 'ongoing' && state.isPublished,
      ).length,
      closedEvents: resolvedStates.filter(
        (state) => state.bookingState === 'closed' || state.bookingState === 'sold_out',
      ).length,
      draftEvents: resolvedStates.filter(
        (state) => state.bookingState === 'draft',
      ).length,
      endedEvents: resolvedStates.filter(
        (state) => state.bookingState === 'ended',
      ).length,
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

      const now = new Date();
      const event = await eventRepository.findOne({
        where: { id: dto.eventId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!event) throw new NotFoundException('Event not found');
      const eventState = resolveEventState(event, now);
      if (!eventState.canBook) {
        throw new BadRequestException(eventState.bookingMessage);
      }

      if (typeof dto.selectedDate !== 'string') {
        throw new BadRequestException('Selected registration date must be valid');
      }
      const selectedDatePart = this.parseStrictDatePart(
        dto.selectedDate,
        'Selected registration date must be valid',
      );
      const timeZone = this.getEventTimeZone(event);
      const eventStartPart = this.getDateTimeParts(event.startDate, timeZone).date;
      const eventEndPart = this.getDateTimeParts(event.endDate, timeZone).date;
      const todayPart = this.getDateTimeParts(now, timeZone).date;
      if (selectedDatePart < eventStartPart || selectedDatePart > eventEndPart) {
        throw new BadRequestException(
          'Selected registration date must be between the event start and end date',
        );
      }
      if (selectedDatePart < todayPart) {
        throw new BadRequestException(
          'Selected registration date cannot be in the past',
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
        if (this.isTimeSlotEnded(timeSlot.slotDate, timeSlot.endTime, timeZone, now)) {
          throw new BadRequestException('The selected time slot has already ended');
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

      const defaultHoldUntil = now.getTime() + 15 * 60 * 1000;
      const eventEndMs = new Date(event.endDate).getTime();
      const slotEndMs = timeSlot
        ? this.localDateTimeToUtc(timeSlot.slotDate, timeSlot.endTime, timeZone).getTime()
        : Number.POSITIVE_INFINITY;
      const maxHoldUntil = Math.min(
        defaultHoldUntil,
        Number.isNaN(eventEndMs) ? defaultHoldUntil : eventEndMs,
        Number.isNaN(slotEndMs) ? defaultHoldUntil : slotEndMs,
      );
      const holdExpiresAt = new Date(Math.max(now.getTime() + 1000, maxHoldUntil));
      const registration = registrationRepository.create({
        ...dto,
        selectedDate: selectedDatePart,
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

    const now = new Date();
    const timeZone = registration.event
      ? this.getEventTimeZone(registration.event)
      : 'UTC';
    const nowParts = this.getDateTimeParts(now, timeZone);
    const selectedDatePart = String(registration.selectedDate ?? '').trim().slice(0, 10);

    if (!/^\d{4}-\d{2}-\d{2}$/.test(selectedDatePart) || selectedDatePart < nowParts.date) {
      throw new NotFoundException('Pass expired');
    }

    if (
      registration.slotEndTimeSnapshot
      && selectedDatePart === nowParts.date
      && this.timeToSeconds(registration.slotEndTimeSnapshot) < this.timeToSeconds(nowParts.time)
    ) {
      throw new NotFoundException('Pass expired');
    }

    if (registration.event?.endDate) {
      const eventEnd = new Date(registration.event.endDate);
      if (!Number.isNaN(eventEnd.getTime()) && eventEnd < now) {
        throw new NotFoundException('Pass expired');
      }
    }

    const eventName =
      (registration.eventNameSnapshot && registration.eventNameSnapshot !== 'Deleted event'
        ? registration.eventNameSnapshot
        : undefined)
      ?? registration.event?.name
      ?? registration.eventNameSnapshot
      ?? 'Deleted event';
    const passName =
      (registration.passNameSnapshot && registration.passNameSnapshot !== 'Deleted pass'
        ? registration.passNameSnapshot
        : undefined)
      ?? registration.pass?.name
      ?? registration.passNameSnapshot
      ?? 'Deleted pass';

    if (registration.isCheckedIn) {
      registration.scanCount = (registration.scanCount ?? 0) + 1;
      await this.registrationRepository.save(registration);

      const scanRecord = await this.recordQrScan({
        registration,
        eventName,
        passName,
        scanResult: 'repeated',
        scannedByAdminId: userId,
      });

      return {
        valid: false,
        repeated: true,
        attendeeName: registration.attendeeName,
        event: eventName,
        pass: passName,
        quantity: registration.quantity,
        selectedDate: registration.selectedDate,
        scanCount: registration.scanCount,
        status: registration.status,
        scannedAt: scanRecord?.scannedAt ?? new Date(),
      };
    }

    registration.isCheckedIn = true;
    registration.scanCount = (registration.scanCount ?? 0) + 1;
    await this.registrationRepository.save(registration);

    const scanRecord = await this.recordQrScan({
      registration,
      eventName,
      passName,
      scanResult: 'allowed',
      scannedByAdminId: userId,
    });

    return {
      valid: true,
      attendeeName: registration.attendeeName,
      event: eventName,
      pass: passName,
      quantity: registration.quantity,
      selectedDate: registration.selectedDate,
      scanCount: registration.scanCount,
      status: registration.status,
      scannedAt: scanRecord?.scannedAt ?? new Date(),
    };
  }

  private async recordQrScan({
    registration,
    eventName,
    passName,
    scanResult,
    scannedByAdminId,
  }: {
    registration: EventRegistration;
    eventName: string;
    passName: string;
    scanResult: 'allowed' | 'repeated';
    scannedByAdminId?: number;
  }): Promise<QrScanHistory | null> {
    if (!this.qrScanHistoryRepository) return null;

    const entry = this.qrScanHistoryRepository.create({
      registrationId: registration.id,
      eventId: registration.eventId ?? registration.event?.id ?? null,
      passId: registration.passId ?? registration.pass?.id ?? null,
      scannedByAdminId: scannedByAdminId ?? null,
      attendeeName: registration.attendeeName || 'Visitor',
      email: registration.email ?? null,
      phone: registration.phone ?? null,
      eventNameSnapshot: eventName,
      passNameSnapshot: passName,
      selectedDate: registration.selectedDate ?? null,
      slotStartTimeSnapshot: registration.slotStartTimeSnapshot ?? null,
      slotEndTimeSnapshot: registration.slotEndTimeSnapshot ?? null,
      quantity: registration.quantity ?? 1,
      scanNumber: registration.scanCount ?? 1,
      scanResult,
    });

    return this.qrScanHistoryRepository.save(entry);
  }

  async scanCount(timeZone?: string) {
    if (!this.qrScanHistoryRepository) {
      return {
        totalScanCount: 0,
        todayScanCount: 0,
        allowedScanCount: 0,
        repeatedScanCount: 0,
      };
    }

    const safeTimeZone = this.getSafeTimeZone(timeZone);
    const todayKey = this.getDateTimeParts(new Date(), safeTimeZone).date;
    const { start: todayStart, end: todayEnd } = this.getLocalDayBounds(todayKey, safeTimeZone);

    const [totalScanCount, todayScanCount, allowedScanCount, repeatedScanCount] = await Promise.all([
      this.qrScanHistoryRepository.count(),
      this.qrScanHistoryRepository
        .createQueryBuilder('scan')
        .where('scan.scannedAt >= :todayStart AND scan.scannedAt < :todayEnd', {
          todayStart,
          todayEnd,
        })
        .getCount(),
      this.qrScanHistoryRepository.count({ where: { scanResult: 'allowed' } }),
      this.qrScanHistoryRepository.count({ where: { scanResult: 'repeated' } }),
    ]);

    return {
      totalScanCount,
      todayScanCount,
      allowedScanCount,
      repeatedScanCount,
    };
  }

  async getScanHistory(filters: {
    search?: string;
    eventId?: number;
    result?: string;
    date?: string;
    fromDate?: string;
    toDate?: string;
    timeZone?: string;
  } = {}) {
    const safeTimeZone = this.getSafeTimeZone(filters.timeZone);
    const summary = await this.scanCount(safeTimeZone);

    if (!this.qrScanHistoryRepository) {
      return {
        records: [],
        summary: {
          ...summary,
          filteredCount: 0,
        },
      };
    }

    const query = this.qrScanHistoryRepository
      .createQueryBuilder('scan')
      .leftJoinAndSelect('scan.registration', 'registration')
      .orderBy('scan.scannedAt', 'DESC')
      .addOrderBy('scan.id', 'DESC');

    if (filters.eventId !== undefined && Number.isInteger(filters.eventId) && filters.eventId > 0) {
      query.andWhere('scan.eventId = :eventId', { eventId: filters.eventId });
    }

    if (filters.result === 'allowed' || filters.result === 'repeated') {
      query.andWhere('scan.scanResult = :result', { result: filters.result });
    }

    const datePattern = /^\d{4}-\d{2}-\d{2}$/;
    if (filters.date && datePattern.test(filters.date)) {
      const { start, end } = this.getLocalDayBounds(filters.date, safeTimeZone);
      query.andWhere('scan.scannedAt >= :dateStart AND scan.scannedAt < :dateEnd', {
        dateStart: start,
        dateEnd: end,
      });
    } else {
      if (filters.fromDate && datePattern.test(filters.fromDate)) {
        const { start } = this.getLocalDayBounds(filters.fromDate, safeTimeZone);
        query.andWhere('scan.scannedAt >= :fromStart', { fromStart: start });
      }
      if (filters.toDate && datePattern.test(filters.toDate)) {
        const { end } = this.getLocalDayBounds(filters.toDate, safeTimeZone);
        query.andWhere('scan.scannedAt < :toEnd', { toEnd: end });
      }
    }

    const trimmedSearch = filters.search?.trim();
    if (trimmedSearch) {
      query.andWhere(
        `(scan.attendeeName ILIKE :search
          OR COALESCE(scan.email, '') ILIKE :search
          OR COALESCE(scan.phone, '') ILIKE :search
          OR scan.eventNameSnapshot ILIKE :search
          OR scan.passNameSnapshot ILIKE :search)`,
        { search: `%${trimmedSearch}%` },
      );
    }

    const rows = await query.getMany();

    const records = rows.map((scan) => ({
      id: scan.id,
      registrationId: scan.registrationId,
      registrationActive: Boolean(scan.registration && !scan.registration.deletedAt),
      eventId: scan.eventId,
      passId: scan.passId,
      scannedByAdminId: scan.scannedByAdminId,
      attendeeName: scan.attendeeName,
      email: scan.email,
      phone: scan.phone,
      eventName: scan.eventNameSnapshot,
      passName: scan.passNameSnapshot,
      selectedDate: scan.selectedDate,
      slotStartTime: scan.slotStartTimeSnapshot,
      slotEndTime: scan.slotEndTimeSnapshot,
      quantity: scan.quantity,
      scanNumber: scan.scanNumber,
      scanResult: scan.scanResult,
      scannedAt: scan.scannedAt,
    }));

    return {
      records,
      summary: {
        ...summary,
        filteredCount: records.length,
      },
    };
  }

  async getDeletedScanHistory() {
    if (!this.qrScanHistoryRepository) {
      return [];
    }

    const deletedScans = await this.qrScanHistoryRepository.find({
      withDeleted: true,
      where: {
        deletedAt: Not(IsNull()),
      },
      order: {
        deletedAt: 'DESC',
        id: 'DESC',
      },
    });

    return deletedScans.map((scan) => ({
      id: scan.id,
      registrationId: scan.registrationId,
      eventId: scan.eventId,
      passId: scan.passId,
      scannedByAdminId: scan.scannedByAdminId,
      attendeeName: scan.attendeeName,
      email: scan.email,
      phone: scan.phone,
      eventName: scan.eventNameSnapshot,
      passName: scan.passNameSnapshot,
      selectedDate: scan.selectedDate,
      slotStartTime: scan.slotStartTimeSnapshot,
      slotEndTime: scan.slotEndTimeSnapshot,
      quantity: scan.quantity,
      scanNumber: scan.scanNumber,
      scanResult: scan.scanResult,
      scannedAt: scan.scannedAt,
      deletedAt: scan.deletedAt,
    }));
  }

  async softDeleteScanHistoryRecord(scanId: number): Promise<{ deleted: true }> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }

    await this.qrScanHistoryRepository.softDelete(scanId);
    return { deleted: true };
  }

  async restoreScanHistoryRecord(scanId: number): Promise<void> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
      withDeleted: true,
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }

    if (!record.deletedAt) {
      throw new BadRequestException('Scan history record is not deleted');
    }

    await this.qrScanHistoryRepository.restore(scanId);
  }

  async permanentlyDeleteScanHistoryRecord(scanId: number): Promise<void> {
    if (!this.qrScanHistoryRepository) {
      throw new Error('QR scan history repository is not configured');
    }

    const record = await this.qrScanHistoryRepository.findOne({
      where: { id: scanId },
      withDeleted: true,
    });

    if (!record) {
      throw new NotFoundException('Scan history record not found');
    }

    await this.qrScanHistoryRepository.delete(scanId);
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

  private parseStrictDatePart(value: string, errorMessage: string): string {
    const trimmed = value.trim();
    const datePart = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? trimmed
      : /^\d{4}-\d{2}-\d{2}T/.test(trimmed)
        ? trimmed.slice(0, 10)
        : '';
    if (!datePart) {
      throw new BadRequestException(errorMessage);
    }
    const parsedDate = new Date(`${datePart}T00:00:00.000Z`);
    if (
      Number.isNaN(parsedDate.getTime())
      || parsedDate.toISOString().slice(0, 10) !== datePart
    ) {
      throw new BadRequestException(errorMessage);
    }
    return datePart;
  }

  private isTimeSlotEnded(
    slotDate: string,
    endTime: string,
    timeZone: string,
    now: Date = new Date(),
  ): boolean {
    const nowParts = this.getDateTimeParts(now, timeZone);
    if (slotDate < nowParts.date) return true;
    if (slotDate === nowParts.date && this.timeToSeconds(endTime) <= this.timeToSeconds(nowParts.time)) {
      return true;
    }
    return false;
  }

  private validateSlotNotInPast(
    event: EventEntity,
    slotDate: string,
    endTime: string,
    now: Date = new Date(),
  ): void {
    const timeZone = this.getEventTimeZone(event);
    if (this.isTimeSlotEnded(slotDate, endTime, timeZone, now)) {
      throw new BadRequestException('Time slot end time cannot be in the past');
    }
  }

  private localDateTimeToUtc(dateKey: string, timeStr: string, timeZone: string): Date {
    const [year, month, day] = dateKey.split('-').map(Number);
    const [hour = 0, minute = 0, second = 0] = timeStr.split(':').map((part) => Number(part) || 0);
    const target = Date.UTC(year, month - 1, day, hour, minute, second);
    let timestamp = target;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const parts = this.getDateTimeParts(new Date(timestamp), timeZone);
      const [pYear, pMonth, pDay] = parts.date.split('-').map(Number);
      const [pHour, pMinute, pSecond] = parts.time.split(':').map(Number);
      const represented = Date.UTC(pYear, pMonth - 1, pDay, pHour, pMinute, pSecond);
      const adjustment = target - represented;
      if (adjustment === 0) return new Date(timestamp);
      timestamp += adjustment;
    }

    return new Date(timestamp);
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

  private getSafeTimeZone(timeZone?: string): string {
    if (typeof timeZone !== 'string' || !timeZone.trim()) return 'UTC';
    try {
      new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date());
      return timeZone;
    } catch {
      return 'UTC';
    }
  }

  private localMidnightToUtc(year: number, month: number, day: number, timeZone: string): Date {
    const target = Date.UTC(year, month - 1, day, 0, 0, 0);
    let timestamp = target;

    for (let attempt = 0; attempt < 4; attempt += 1) {
      const parts = this.getDateTimeParts(new Date(timestamp), timeZone);
      const [pYear, pMonth, pDay] = parts.date.split('-').map(Number);
      const [pHour, pMinute, pSecond] = parts.time.split(':').map(Number);
      const represented = Date.UTC(pYear, pMonth - 1, pDay, pHour, pMinute, pSecond);
      const adjustment = target - represented;
      if (adjustment === 0) return new Date(timestamp);
      timestamp += adjustment;
    }

    return new Date(timestamp);
  }

  private getLocalDayBounds(dateKey: string, timeZone: string): { start: Date; end: Date } {
    const [year, month, day] = dateKey.split('-').map(Number);
    const start = this.localMidnightToUtc(year, month, day, timeZone);
    const nextUtc = new Date(Date.UTC(year, month - 1, day + 1));
    const end = this.localMidnightToUtc(
      nextUtc.getUTCFullYear(),
      nextUtc.getUTCMonth() + 1,
      nextUtc.getUTCDate(),
      timeZone,
    );
    return { start, end };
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
