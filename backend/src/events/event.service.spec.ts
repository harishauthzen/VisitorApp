import { BadRequestException } from '@nestjs/common';
import { describe, it, expect, vi } from 'vitest';
import { EventController } from './event.controller.js';
import { EventService } from './event.service.js';
import { EventEntity } from './event.entity.js';
import { EventPass } from './event-pass.entity.js';
import { EventRegistration } from './event-registration.entity.js';
import { EventTimeSlot } from './event-time-slot.entity.js';

function makeRegistrationFixture({
  eventOverrides = {},
  passOverrides = {},
  timeSlot = null,
  timeSlotPassBooked = 0,
  registrations = [],
} = {}) {
  const event = {
    id: 7,
    name: 'Event',
    isActive: true,
    timeSlotsEnabled: false,
    dynamicPricingEnabled: false,
    startDate: '2099-09-10T00:00:00.000Z',
    endDate: '2099-09-15T23:59:59.000Z',
    ...eventOverrides,
  };
  const pass = {
    id: 1,
    name: 'Standard',
    totalSlots: 100,
    soldSlots: 20,
    price: 1000,
    isActive: true,
    eventId: event.id,
    ...passOverrides,
  };
  const eventRepo = {
    findOne: vi.fn().mockResolvedValue(event),
    find: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue({ affected: 0 }),
    save: vi.fn().mockImplementation(async (value) => value),
  };
  const passRepo = {
    findOne: vi.fn().mockResolvedValue(pass),
    find: vi.fn().mockResolvedValue([]),
    save: vi.fn().mockImplementation(async (value) => value),
  };
  const timeSlotRepo = {
    findOne: vi.fn().mockResolvedValue(timeSlot),
    find: vi.fn().mockResolvedValue([]),
    save: vi.fn().mockImplementation(async (value) => value),
    remove: vi.fn().mockImplementation(async (value) => value),
    create: vi.fn((value) => value),
  };
  const registrationQueryBuilder = {
    withDeleted: vi.fn().mockReturnThis(),
    select: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    getRawOne: vi.fn().mockResolvedValue({ bookedSlots: timeSlotPassBooked }),
  };
  const registrationRepo = {
    find: vi.fn().mockResolvedValue(registrations),
    count: vi.fn().mockResolvedValue(0),
    createQueryBuilder: vi.fn().mockReturnValue(registrationQueryBuilder),
    findOne: vi.fn().mockImplementation(async ({ where }) =>
      registrations.find((registration) =>
        registration.id === where.id && registration.userId === where.userId,
      ) ?? null),
    create: vi.fn((value) => value),
    save: vi.fn().mockImplementation(async (value) => ({ ...value, id: value.id ?? 9 })),
  };
  const repositories = new Map([
    [EventEntity, eventRepo],
    [EventPass, passRepo],
    [EventRegistration, registrationRepo],
    [EventTimeSlot, timeSlotRepo],
  ]);
  const manager = {
    getRepository: vi.fn((entity) => repositories.get(entity)),
  };
  const dataSource = {
    transaction: vi.fn((callback) => callback(manager)),
  };
  const service = new EventService(
    dataSource as any,
    passRepo as any,
    registrationRepo as any,
    eventRepo as any,
    timeSlotRepo as any,
  );
  return {
    service,
    event,
    pass,
    eventRepo,
    timeSlotRepo,
    passRepo,
    registrationRepo,
    dataSource,
  };
}

describe('EventService', () => {
  it('returns empty collections for trash endpoints when no records are deleted', async () => {
    const eventRepo = { find: vi.fn().mockResolvedValue([]) };
    const passRepo = { find: vi.fn().mockResolvedValue([]) };
    const registrationRepo = { find: vi.fn().mockResolvedValue([]) };
    const service = new EventService(
      {} as any,
      passRepo as any,
      registrationRepo as any,
      eventRepo as any,
    );

    await expect(service.getAllDeletedEvents()).resolves.toEqual([]);
    await expect(service.getDeletedPasses()).resolves.toEqual([]);
    await expect(service.getAllDeletedRegistrations()).resolves.toEqual([]);
  });

  it('should deactivate active events whose end time has passed', async () => {
    const eventRepo = {
      update: vi.fn().mockResolvedValue({ affected: 1 }),
      find: vi.fn().mockResolvedValue([]),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      {} as any,
      eventRepo as any,
    );

    await expect(service.getEvents()).resolves.toEqual([]);

    const [criteria, update] = eventRepo.update.mock.calls[0];
    expect(criteria.isActive).toBe(true);
    expect(criteria.endDate.type).toBe('lessThanOrEqual');
    expect(criteria.endDate.value).toBeInstanceOf(Date);
    expect(update).toEqual({ isActive: false });
  });

  it('should reactivate an inactive event when an admin moves its end time into the future', async () => {
    const eventRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 7,
        startDate: '2020-01-01T00:00:00.000Z',
        endDate: '2020-01-02T00:00:00.000Z',
        isActive: false,
      }),
      save: vi.fn().mockImplementation(async (event) => ({ ...event })),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      {} as any,
      eventRepo as any,
    );

    await expect(
      service.updateEvent(7, {
        startDate: '2099-01-01T00:00:00.000Z',
        endDate: '2099-01-02T00:00:00.000Z',
      }),
    ).resolves.toMatchObject({ isActive: true });
  });

  it('should count only confirmed registrations toward dashboard revenue', async () => {
    const revenueQuery = {
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawOne: vi.fn().mockResolvedValue({ totalRevenue: '1250' }),
    };
    const eventRepo = {
      update: vi.fn().mockResolvedValue({ affected: 0 }),
      find: vi.fn().mockResolvedValue([]),
    };
    const passRepo = {
      count: vi.fn().mockResolvedValue(0),
      createQueryBuilder: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        getRawOne: vi.fn().mockResolvedValue({ totalSoldSlots: '0' }),
      }),
    };
    const registrationRepo = {
      count: vi.fn().mockResolvedValue(2),
      createQueryBuilder: vi.fn().mockReturnValue(revenueQuery),
    };
    const service = new EventService(
      {} as any,
      passRepo as any,
      registrationRepo as any,
      eventRepo as any,
    );

    await expect(service.getAdminDashboardSummary()).resolves.toMatchObject({
      totalRegistrations: 2,
      totalRevenue: 1250,
    });
    expect(revenueQuery.where).toHaveBeenCalledWith(
      'registration.status = :status',
      { status: 'confirmed' },
    );
  });

  it('preserves date-only booking and stores a fixed-price pending hold by default', async () => {
    const fixture = makeRegistrationFixture({
      passOverrides: { name: 'Premium', price: 1500, soldSlots: 90 },
    });

    const registration = await fixture.service.createRegistration({
      eventId: 7,
      passId: 1,
      attendeeName: 'John Doe',
      email: 'john@example.com',
      phone: '+1234567890',
      quantity: 5,
      selectedDate: '2099-09-12',
    },1);

    expect(registration).toMatchObject({
      quantity: 5,
      amount: 7500,
      status: 'pending',
      passPriceSnapshot: '1500',
      priceIncreasePercentSnapshot: 0,
      timeSlotId: null,
    });
    expect(registration.holdExpiresAt.getTime()).toBeGreaterThan(Date.now());
    expect(fixture.pass.soldSlots).toBe(95);
    expect(fixture.passRepo.save).toHaveBeenCalled();
    expect(fixture.registrationRepo.save).toHaveBeenCalled();
  });

  it('applies capacity pricing independently to a normal event pass', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: { dynamicPricingEnabled: true },
      passOverrides: { totalSlots: 100, soldSlots: 51, price: 1000 },
    });

    const registration = await fixture.service.createRegistration({
      eventId: 7,
      passId: 1,
      attendeeName: 'Pricing Visitor',
      email: 'pricing@example.com',
      phone: '1234567890',
      quantity: 2,
      selectedDate: '2099-09-12',
    }, 3);

    expect(registration).toMatchObject({
      amount: 2100,
      passPriceSnapshot: '1050',
      basePriceSnapshot: '1000',
      priceIncreasePercentSnapshot: 5,
    });
    expect(fixture.pass.soldSlots).toBe(53);
  });

  it('returns a current server-calculated price for normal-event pass options', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: { dynamicPricingEnabled: true },
      passOverrides: { soldSlots: 51, price: 1000 },
    });
    fixture.event.passes = [fixture.pass];

    await expect(fixture.service.getEventById(7))
      .resolves.toMatchObject({
        passes: [{ priceIncreasePercent: 5, currentPrice: 1050 }],
      });
  });

  it('requires and reserves an available event time slot', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 21,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true, dynamicPricingEnabled: true },
      passOverrides: { price: 1000, totalSlots: 40 },
      timeSlot: slot,
      timeSlotPassBooked: 21,
    });

    const registration = await fixture.service.createRegistration({
      eventId: 7,
      passId: 1,
      timeSlotId: 12,
      attendeeName: 'Timed Visitor',
      email: 'timed@example.com',
      phone: '1234567890',
      quantity: 2,
      selectedDate: '2099-09-12',
    }, 3);

    expect(registration).toMatchObject({
      timeSlotId: 12,
      slotStartTimeSnapshot: '10:00',
      amount: 2100,
      priceIncreasePercentSnapshot: 5,
    });
    expect(slot.bookedSlots).toBe(23);
    expect(fixture.pass.soldSlots).toBe(22);
    expect(fixture.timeSlotRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(fixture.passRepo.findOne).toHaveBeenCalledWith(
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
  });

  it('creates non-overlapping slots only for opted-in events', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true },
    });
    const slotDetails = {
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
    };

    await expect(fixture.service.createEventTimeSlot(7, slotDetails))
      .resolves.toMatchObject({ eventId: 7, isActive: true });

    fixture.timeSlotRepo.find.mockResolvedValue([{
      id: 1,
      slotDate: '2099-09-12',
      startTime: '10:00:00',
      endTime: '11:00:00',
      isActive: true,
    }]);
    await expect(fixture.service.createEventTimeSlot(7, {
      ...slotDetails,
      startTime: '10:30',
      endTime: '11:30',
    })).rejects.toThrow('cannot overlap');

    const dateOnlyFixture = makeRegistrationFixture();
    await expect(dateOnlyFixture.service.createEventTimeSlot(7, slotDetails))
      .rejects.toThrow('Enable time-slot booking');
  });

  it('allows disabling a slot even when it has existing bookings', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00:00',
      endTime: '11:00:00',
      bookedSlots: 8,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true },
      timeSlot: slot,
      passOverrides: { totalSlots: 3 },
      timeSlotPassBooked: 2,
    });

    await expect(fixture.service.updateEventTimeSlot(7, 12, { isActive: false }))
      .resolves.toMatchObject({ id: 12, isActive: false });
    expect(fixture.timeSlotRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ isActive: false }),
    );
  });

  it('allows a valid disabled slot to be enabled again', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00:00',
      endTime: '11:00:00',
      bookedSlots: 3,
      isActive: false,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true, timeZone: 'Asia/Kolkata' },
      timeSlot: slot,
    });

    await expect(fixture.service.updateEventTimeSlot(7, 12, {
      isActive: true,
    })).resolves.toMatchObject({ id: 12, isActive: true });
  });

  it('removes an empty slot but protects slots with active reservations', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 0,
      isActive: false,
    };
    const fixture = makeRegistrationFixture({ timeSlot: slot });

    await expect(fixture.service.deleteEventTimeSlot(7, 12))
      .resolves.toEqual({ deleted: true });
    expect(fixture.timeSlotRepo.remove).toHaveBeenCalledWith(slot);

    fixture.registrationRepo.count.mockResolvedValue(1);
    await expect(fixture.service.deleteEventTimeSlot(7, 12))
      .rejects.toThrow('disable it instead');
  });

  it('allows removing an archived/out-of-range slot with historical bookings while detaching timeSlotId', async () => {
    const archivedSlot = {
      id: 15,
      eventId: 7,
      slotDate: '2020-01-01',
      startTime: '19:00',
      endTime: '19:30',
      bookedSlots: 4,
      isActive: false,
    };
    const fixture = makeRegistrationFixture({ timeSlot: archivedSlot });
    fixture.registrationRepo.update = vi.fn().mockResolvedValue({ affected: 1 });
    fixture.registrationRepo.count.mockResolvedValue(0);

    await expect(fixture.service.deleteEventTimeSlot(7, 15))
      .resolves.toEqual({ deleted: true });
    expect(fixture.registrationRepo.update).toHaveBeenCalledWith(
      { timeSlotId: 15 },
      { timeSlotId: null },
    );
    expect(fixture.timeSlotRepo.remove).toHaveBeenCalledWith(archivedSlot);
  });

  it('supports opening-day custom hours, boundary alignment, and weekday filtering in bulk slot generation', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        timeZone: 'UTC',
        startDate: '2099-08-10T18:45:00.000Z', // Monday 18:45
        endDate: '2099-08-12T18:45:00.000Z',   // Wednesday 18:45
      },
    });
    fixture.timeSlotRepo.find.mockResolvedValue([]);
    fixture.timeSlotRepo.create.mockImplementation((v: any) => ({ ...v }));
    fixture.timeSlotRepo.save.mockImplementation(async (rows: any[]) =>
      rows.map((row, idx) => ({ id: idx + 1, ...row })),
    );

    // 2099-08-10 = Mon (1), 2099-08-11 = Tue (2), 2099-08-12 = Wed (3)
    const result = await fixture.service.bulkCreateEventTimeSlots(7, {
      startDate: '2099-08-10',
      endDate: '2099-08-12',
      dayStartTime: '09:00',
      dayEndTime: '12:00',
      durationMinutes: 60,
      breakMinutes: 30,
      daysOfWeek: [1, 3], // Mon & Wed only (skip Tue)
      alignBoundaryDays: true,
      firstDayStartTime: '18:45',
      firstDayEndTime: '22:00',
    });

    expect(result.createdCount).toBe(4);
    expect(result.skippedReasons.weekdayExcluded).toBe(1);
    expect(result.slots.map((s) => `${s.slotDate} ${s.startTime}-${s.endTime}`)).toEqual([
      '2099-08-10 18:45-19:45',
      '2099-08-10 20:15-21:15',
      '2099-08-12 09:00-10:00',
      '2099-08-12 10:30-11:30',
    ]);
  });

  it('rejects slot times outside event start and end bounds on boundary dates', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        startDate: '2099-09-10T10:00:00.000Z',
        endDate: '2099-09-10T18:00:00.000Z',
      },
    });

    await expect(fixture.service.createEventTimeSlot(7, {
      slotDate: '2099-09-10',
      startTime: '09:59',
      endTime: '10:30',
    })).rejects.toThrow('cannot start before the event start time');

    await expect(fixture.service.createEventTimeSlot(7, {
      slotDate: '2099-09-10',
      startTime: '17:30',
      endTime: '18:01',
    })).rejects.toThrow('cannot end after the event end time');
  });

  it('checks event boundaries in the event time zone instead of UTC', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        timeZone: 'Asia/Kolkata',
        startDate: '2099-09-10T03:30:00.000Z',
        endDate: '2099-09-10T12:30:00.000Z',
      },
    });

    await expect(fixture.service.createEventTimeSlot(7, {
      slotDate: '2099-09-10',
      startTime: '08:59',
      endTime: '09:30',
      timeZone: 'Asia/Kolkata',
    })).rejects.toThrow('cannot start before the event start time');

    await expect(fixture.service.createEventTimeSlot(7, {
      slotDate: '2099-09-10',
      startTime: '17:30',
      endTime: '18:01',
      timeZone: 'Asia/Kolkata',
    })).rejects.toThrow('cannot end after the event end time');
  });

  it('allows each timed slot to use the pass capacity independently of other slots', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 3,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true },
      passOverrides: { totalSlots: 3, soldSlots: 3 },
      timeSlot: slot,
      timeSlotPassBooked: 2,
    });

    const registration = await fixture.service.createRegistration({
      eventId: 7,
      passId: 1,
      timeSlotId: 12,
      attendeeName: 'Timed Visitor',
      email: 'timed@example.com',
      phone: '1234567890',
      quantity: 1,
      selectedDate: '2099-09-12',
    }, 3);

    expect(registration.timeSlotId).toBe(12);
    expect(fixture.pass.soldSlots).toBe(4);
  });

  it('allows editing an unbooked slot schedule and rejects rescheduling a booked or overlapping slot', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-10',
      startTime: '10:00:00',
      endTime: '11:00:00',
      bookedSlots: 0,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        startDate: '2099-09-10T09:00:00.000Z',
        endDate: '2099-09-12T18:00:00.000Z',
      },
      timeSlot: slot,
    });
    fixture.timeSlotRepo.find.mockResolvedValue([
      slot,
      {
        id: 13,
        eventId: 7,
        slotDate: '2099-09-11',
        startTime: '14:00:00',
        endTime: '15:00:00',
        bookedSlots: 0,
        isActive: true,
      },
    ]);

    await expect(fixture.service.updateEventTimeSlot(7, 12, {
      slotDate: '2099-09-11',
      startTime: '11:30',
      endTime: '12:30',
    })).resolves.toMatchObject({
      id: 12,
      slotDate: '2099-09-11',
      startTime: '11:30',
      endTime: '12:30',
    });

    await expect(fixture.service.updateEventTimeSlot(7, 12, {
      slotDate: '2099-09-11',
      startTime: '14:30',
      endTime: '15:30',
    })).rejects.toThrow('cannot overlap');

    slot.bookedSlots = 2;
    await expect(fixture.service.updateEventTimeSlot(7, 12, {
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
    })).rejects.toThrow('cannot be moved or rescheduled');
  });

  it('rejects slot updates that cross the event start-time boundary', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-10',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 0,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        startDate: '2099-09-10T10:00:00.000Z',
        endDate: '2099-09-10T18:00:00.000Z',
      },
      timeSlot: slot,
    });

    await expect(fixture.service.updateEventTimeSlot(7, 12, {
      startTime: '09:30',
    })).rejects.toThrow('cannot start before the event start time');
  });

  it('rejects event time changes that would leave an active slot outside its bounds', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-10',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 0,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeSlotsEnabled: true,
        startDate: '2099-09-10T10:00:00.000Z',
        endDate: '2099-09-10T18:00:00.000Z',
      },
    });
    fixture.timeSlotRepo.find.mockResolvedValue([slot]);

    await expect(fixture.service.updateEvent(7, {
      startDate: '2099-09-10T10:30:00.000Z',
    })).rejects.toThrow('cannot start before the event start time');
  });

  it('keeps time-slot mode enabled while active timed reservations exist', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true },
    });
    fixture.registrationRepo.count.mockResolvedValue(1);

    await expect(fixture.service.updateEvent(7, {
      timeSlotsEnabled: false,
    })).rejects.toThrow('disable individual slots instead');
  });

  it('returns fresh slot availability and its current pricing tier', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00:00',
      endTime: '11:00:00',
      bookedSlots: 51,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true, dynamicPricingEnabled: true },
      passOverrides: { totalSlots: 100 },
      timeSlotPassBooked: 51,
    });
    fixture.timeSlotRepo.find.mockResolvedValue([slot]);

    await expect(fixture.service.getEventTimeSlots(7, slot.slotDate, 1))
      .resolves.toMatchObject([
        { id: 12, remainingCapacity: 49, priceIncreasePercent: 5 },
      ]);
  });

  it('rejects a time-slot booking that omits its slot or exceeds its remaining capacity', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 2,
      isActive: true,
    };
    const fixture = makeRegistrationFixture({
      eventOverrides: { timeSlotsEnabled: true },
      passOverrides: { totalSlots: 3 },
      timeSlotPassBooked: 2,
      timeSlot: slot,
    });
    const details = {
      eventId: 7,
      passId: 1,
      attendeeName: 'Timed Visitor',
      email: 'timed@example.com',
      phone: '1234567890',
      quantity: 2,
      selectedDate: '2099-09-12',
    };

    await expect(fixture.service.createRegistration(details, 3))
      .rejects.toThrow('Choose an available time slot');
    await expect(fixture.service.createRegistration({ ...details, timeSlotId: 12 }, 3))
      .rejects.toThrow('Not enough places remain');
    await expect(fixture.service.createRegistration({
      ...details,
      timeSlotId: 12,
      quantity: 1,
      selectedDate: '2099-09-13',
    }, 3)).rejects.toThrow('not available for this date');
    expect(slot.bookedSlots).toBe(2);
    expect(fixture.pass.soldSlots).toBe(20);
  });

  it('releases pending pass and time-slot inventory when the owner cancels', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 23,
      isActive: true,
    };
    const registration = {
      id: 9,
      userId: 3,
      status: 'pending',
      passId: 1,
      timeSlotId: 12,
      quantity: 2,
    };
    const fixture = makeRegistrationFixture({
      timeSlot: slot,
      registrations: [registration],
      passOverrides: { soldSlots: 22 },
    });

    await expect(fixture.service.cancelPendingRegistration(9, 3))
      .resolves.toMatchObject({ status: 'cancelled' });
    expect(fixture.pass.soldSlots).toBe(20);
    expect(slot.bookedSlots).toBe(21);
  });

  it('prevents another user from cancelling a reservation', async () => {
    const registration = {
      id: 9,
      userId: 3,
      status: 'pending',
      passId: 1,
      quantity: 2,
    };
    const fixture = makeRegistrationFixture({
      registrations: [registration],
      passOverrides: { soldSlots: 22 },
    });

    await expect(fixture.service.cancelPendingRegistration(9, 4))
      .rejects.toThrow('Registration not found');
    expect(fixture.pass.soldSlots).toBe(22);
  });

  it('does not allow a visitor to cancel a confirmed registration', async () => {
    const registration = {
      id: 9,
      userId: 3,
      status: 'confirmed',
      passId: 1,
      quantity: 2,
    };
    const fixture = makeRegistrationFixture({
      registrations: [registration],
      passOverrides: { soldSlots: 22 },
    });

    await expect(fixture.service.cancelPendingRegistration(9, 3))
      .rejects.toThrow('Only pending registrations');
    expect(fixture.pass.soldSlots).toBe(22);
  });

  it('expires pending holds and releases inventory exactly once', async () => {
    const slot = {
      id: 12,
      eventId: 7,
      slotDate: '2099-09-12',
      startTime: '10:00',
      endTime: '11:00',
      bookedSlots: 23,
      isActive: true,
    };
    const expiredRegistration = {
      id: 9,
      userId: 3,
      status: 'pending',
      passId: 1,
      timeSlotId: 12,
      quantity: 2,
    };
    const fixture = makeRegistrationFixture({
      timeSlot: slot,
      registrations: [expiredRegistration],
      passOverrides: { soldSlots: 22 },
    });

    await expect(fixture.service.expirePendingRegistrations()).resolves.toBe(1);
    expect(expiredRegistration.status).toBe('cancelled');
    expect(fixture.pass.soldSlots).toBe(20);
    expect(slot.bookedSlots).toBe(21);
  });

  it('should reject registration when requested slots exceed available capacity', async () => {
    const fixture = makeRegistrationFixture({
      passOverrides: {
        eventId: 2,
        totalSlots: 10,
        soldSlots: 8,
        price: 500,
      },
      eventOverrides: { id: 2 },
    });
    await expect(
      fixture.service.createRegistration({
        eventId: 2,
        passId: 1,
        attendeeName: 'Jane Doe',
        email: 'jane@example.com',
        phone: '+1987654321',
        quantity: 5,
        selectedDate: '2026-09-12',
      },1),
    ).rejects.toThrow(BadRequestException);
  });

  it('should reject registration dates outside the event date range', async () => {
    const fixture = makeRegistrationFixture({
      eventOverrides: {
        id: 8,
        startDate: '2099-09-10T00:00:00.000Z',
        endDate: '2099-09-15T23:59:59.000Z',
      },
      passOverrides: { eventId: 8, totalSlots: 50, soldSlots: 5 },
    });

    await expect(
      fixture.service.createRegistration({
        eventId: 8,
        passId: 1,
        attendeeName: 'Valid Day',
        email: 'valid@example.com',
        phone: '1234567890',
        quantity: 1,
        selectedDate: '2099-09-12',
      },1),
    ).resolves.toMatchObject({ selectedDate: '2099-09-12' });

    await expect(
      fixture.service.createRegistration({
        eventId: 8,
        passId: 1,
        attendeeName: 'Invalid Day',
        email: 'invalid@example.com',
        phone: '1234567890',
        quantity: 1,
        selectedDate: '2099-09-16',
      },1),
    ).rejects.toThrow(BadRequestException);
  });

  it('should allow a valid user to register a different attendee email or phone and admin payloads should pass through', async () => {
    const createRegistration = vi.fn().mockResolvedValue({ id: 77 });
    const controller = new EventController({ createRegistration } as any);

    await expect(
      controller.createRegistration(
        {
          user: { id: 10, email: 'me@example.com', phone: '+15550000000', type: 'USER', role: 'user' },
        } as any,
        5,
        {
          attendeeName: 'Guest User',
          email: 'guest@example.com',
          phone: '+15550001111',
          quantity: 2,
          passId: 1,
          selectedDate: '2026-09-12',
        },
      ),
    ).resolves.toEqual({ id: 77 });

    await expect(
      controller.createRegistration(
        {
          user: { id: 99, email: 'admin@example.com', type: 'ADMIN', role: 'admin' },
        } as any,
        5,
        {
          attendeeName: 'Admin Registration',
          email: 'admin-attendee@example.com',
          quantity: 1,
          passId: 2,
          selectedDate: '2026-09-13',
        },
      ),
    ).resolves.toEqual({ id: 77 });

    expect(createRegistration).toHaveBeenCalledTimes(2);
  });

  it('passes the authenticated account id to pending-reservation cancellation', async () => {
    const cancelPendingRegistration = vi.fn().mockResolvedValue({ id: 15, status: 'cancelled' });
    const controller = new EventController({ cancelPendingRegistration } as any);

    await expect(controller.cancelPendingRegistration(
      { user: { id: 42 } } as any,
      15,
    )).resolves.toMatchObject({ status: 'cancelled' });
    expect(cancelPendingRegistration).toHaveBeenCalledWith(15, 42);
  });

  it('should update an event and a pass by id for admin management', async () => {
    const eventRepo = {
      findOne: vi.fn().mockResolvedValue({ id: 7, name: 'Old Name' }),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
      delete: vi.fn().mockResolvedValue({ affected: 1 }),
      save: vi.fn().mockImplementation(async (event) => ({ ...event })),
    };

    const passRepo = {
      findOne: vi.fn().mockResolvedValue({ id: 3, eventId: 7, name: 'Old Pass' }),
      update: vi.fn().mockResolvedValue({ affected: 1 }),
      delete: vi.fn().mockResolvedValue({ affected: 1 }),
      save: vi.fn().mockImplementation(async (pass) => ({ ...pass })),
    };

    const registrationRepo = { create: vi.fn(), save: vi.fn() };
    const service = new EventService(
      {} as any,
      passRepo as any,
      registrationRepo as any,
      eventRepo as any,
    );

    await expect(service.updateEvent(7, { name: 'New Name' })).resolves.toMatchObject({ id: 7, name: 'New Name' });
    await expect(service.updatePass(7, 3, { name: 'Updated Pass' })).resolves.toMatchObject({ id: 3, eventId: 7, name: 'Updated Pass' });
    await expect(service.deleteEvent(7)).resolves.toEqual({ deleted: true });
    await expect(service.deletePass(7, 3)).resolves.toEqual({ deleted: true });
  });

  it('rejects QR check-in for registrations that are not confirmed', async () => {
    const registration = {
      qrToken: 'pending-token',
      selectedDate: '2099-12-31',
      status: 'pending',
      isCheckedIn: false,
    };
    const registrationRepo = {
      findOne: vi.fn().mockResolvedValue(registration),
      save: vi.fn(),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      registrationRepo as any,
      {} as any,
    );

    await expect(
      service.verifyQr('pending-token', 1),
    ).rejects.toThrow(BadRequestException);
    expect(registrationRepo.save).not.toHaveBeenCalled();
  });

  it('continues to check in confirmed registrations', async () => {
    const registration = {
      qrToken: 'confirmed-token',
      selectedDate: '2099-12-31',
      status: 'confirmed',
      isCheckedIn: false,
      scanCount: 0,
      attendeeName: 'Visitor',
      quantity: 1,
    };
    const registrationRepo = {
      findOne: vi.fn().mockResolvedValue(registration),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      registrationRepo as any,
      {} as any,
    );

    await expect(
      service.verifyQr('confirmed-token', 1),
    ).resolves.toMatchObject({ valid: true, status: 'confirmed' });
    expect(registrationRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ isCheckedIn: true, scanCount: 1 }),
    );
  });

  it('records persistent QR scan history for allowed and repeated scans', async () => {
    const registration = {
      id: 42,
      eventId: 7,
      passId: 3,
      qrToken: 'confirmed-token',
      selectedDate: '2099-12-31',
      slotStartTimeSnapshot: '10:00:00',
      slotEndTimeSnapshot: '11:00:00',
      status: 'confirmed',
      isCheckedIn: false,
      scanCount: 0,
      attendeeName: 'Aarav Patel',
      email: 'aarav@example.com',
      phone: '9876543210',
      quantity: 2,
      eventNameSnapshot: 'Design Summit',
      passNameSnapshot: 'VIP Pass',
    };
    const registrationRepo = {
      findOne: vi.fn().mockResolvedValue(registration),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const scanHistoryRepo = {
      create: vi.fn((value) => value),
      save: vi.fn().mockImplementation(async (value) => ({
        id: 101,
        scannedAt: new Date('2099-12-31T05:00:00.000Z'),
        ...value,
      })),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      registrationRepo as any,
      {} as any,
      {} as any,
      scanHistoryRepo as any,
    );

    await expect(service.verifyQr('confirmed-token', 9)).resolves.toMatchObject({
      valid: true,
      scanCount: 1,
      attendeeName: 'Aarav Patel',
      event: 'Design Summit',
      pass: 'VIP Pass',
    });
    expect(scanHistoryRepo.save).toHaveBeenNthCalledWith(1, expect.objectContaining({
      registrationId: 42,
      eventId: 7,
      scannedByAdminId: 9,
      attendeeName: 'Aarav Patel',
      eventNameSnapshot: 'Design Summit',
      passNameSnapshot: 'VIP Pass',
      scanResult: 'allowed',
      scanNumber: 1,
    }));

    await expect(service.verifyQr('confirmed-token', 9)).resolves.toMatchObject({
      valid: false,
      repeated: true,
      scanCount: 2,
    });
    expect(scanHistoryRepo.save).toHaveBeenNthCalledWith(2, expect.objectContaining({
      registrationId: 42,
      scanResult: 'repeated',
      scanNumber: 2,
    }));
  });

  it('supports Approach 1 partial group check-in, preview prompt, over-admit guard, and undo', async () => {
    const registration: any = {
      id: 77,
      publicId: 'REG-GRP010',
      attendeeName: 'Meera Group',
      email: 'meera@example.com',
      phone: '9999999999',
      quantity: 10,
      selectedDate: '2099-05-01',
      status: 'confirmed',
      isCheckedIn: false,
      checkedInCount: 0,
      scanCount: 0,
      eventId: 10,
      passId: 2,
      event: { id: 10, name: 'Music Fest', endDate: new Date('2099-05-02T20:00:00.000Z'), timeZone: 'UTC' },
      pass: { id: 2, name: 'Group Pass' },
    };
    const savedScans: any[] = [];
    const registrationRepo: any = {
      findOne: vi.fn().mockImplementation(async () => registration),
      save: vi.fn().mockImplementation(async (val) => val),
    };
    const scanHistoryRepo: any = {
      create: vi.fn((val) => ({ id: savedScans.length + 1, publicId: `SCN-GRP23${savedScans.length + 2}`, scannedAt: new Date(), ...val })),
      save: vi.fn().mockImplementation(async (val) => { savedScans.push(val); return val; }),
      find: vi.fn().mockImplementation(async () => [...savedScans].reverse()),
      findOne: vi.fn().mockImplementation(async ({ where }: any) =>
        savedScans.find((s) => (where?.publicId ? s.publicId === where.publicId : s.id === where?.id)) ?? null,
      ),
      softRemove: vi.fn().mockImplementation(async (row) => { row.deletedAt = new Date(); return row; }),
    };
    const service = new EventService(
      undefined as any,
      undefined as any,
      registrationRepo,
      undefined as any,
      undefined as any,
      scanHistoryRepo,
    );

    const preview = await service.verifyQr('group-token', 5, undefined, { previewOnly: true });
    expect(preview).toMatchObject({
      valid: false,
      pendingSelection: true,
      requiresCountSelection: true,
      checkedInCount: 0,
      remainingCount: 10,
      quantity: 10,
    });
    expect(registrationRepo.save).not.toHaveBeenCalled();

    const firstBatch = await service.verifyQr('group-token', 5, undefined, { admitCount: 3 });
    expect(firstBatch).toMatchObject({
      valid: true,
      partial: true,
      checkInState: 'partial',
      admittedCount: 3,
      checkedInCount: 3,
      remainingCount: 7,
      quantity: 10,
    });
    expect(registration.isCheckedIn).toBe(false);
    expect(registration.checkedInCount).toBe(3);

    await expect(
      service.verifyQr('group-token', 5, undefined, { admitCount: 8 }),
    ).rejects.toThrow('Only 7 entries remaining');

    const finalBatch = await service.verifyQr('group-token', 5, undefined, { admitCount: 7 });
    expect(finalBatch).toMatchObject({
      valid: true,
      partial: false,
      checkInState: 'full',
      admittedCount: 7,
      checkedInCount: 10,
      remainingCount: 0,
    });
    expect(registration.isCheckedIn).toBe(true);

    const extraAttempt = await service.verifyQr('group-token', 5, undefined, { previewOnly: true });
    expect(extraAttempt).toMatchObject({
      valid: false,
      repeated: true,
      checkedInCount: 10,
      remainingCount: 0,
    });

    const undone = await service.undoQrCheckIn(finalBatch.scanPublicId!);
    expect(undone).toMatchObject({
      undone: true,
      undoneCount: 7,
      checkedInCount: 3,
      remainingCount: 7,
      isCheckedIn: false,
    });
    expect(registration.checkedInCount).toBe(3);
    expect(registration.isCheckedIn).toBe(false);
  });

  it('computes total and today scan counts from qr_scan_history independently of registrations', async () => {
    const registrationRepo = {
      find: vi.fn().mockResolvedValue([]),
    };
    const todayQueryBuilder = {
      where: vi.fn().mockReturnThis(),
      getCount: vi.fn().mockResolvedValue(3),
    };
    const scanHistoryRepo = {
      count: vi.fn()
        .mockResolvedValueOnce(12)
        .mockResolvedValueOnce(8)
        .mockResolvedValueOnce(3)
        .mockResolvedValueOnce(1),
      createQueryBuilder: vi.fn().mockReturnValue(todayQueryBuilder),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      registrationRepo as any,
      {} as any,
      {} as any,
      scanHistoryRepo as any,
    );

    await expect(service.scanCount('Asia/Kolkata')).resolves.toEqual({
      totalScanCount: 12,
      todayScanCount: 3,
      allowedScanCount: 8,
      repeatedScanCount: 3,
      rejectedScanCount: 1,
    });
    expect(registrationRepo.find).not.toHaveBeenCalled();
  });

  it('returns filtered scan history records and supports soft-delete, trash listing, restore, and permanent delete', async () => {
    const sampleScan = {
      id: 55,
      registrationId: null,
      registration: null,
      eventId: 7,
      passId: 3,
      scannedByAdminId: 9,
      attendeeName: 'Deleted Reg Visitor',
      email: 'visitor@example.com',
      phone: '9999999999',
      eventNameSnapshot: 'Design Summit',
      passNameSnapshot: 'VIP Pass',
      selectedDate: '2099-12-31',
      slotStartTimeSnapshot: '10:00:00',
      slotEndTimeSnapshot: '11:00:00',
      quantity: 2,
      scanNumber: 1,
      scanResult: 'allowed',
      scannedAt: new Date('2099-12-31T05:00:00.000Z'),
      deletedAt: null as Date | null,
    };
    const historyQueryBuilder = {
      leftJoinAndSelect: vi.fn().mockReturnThis(),
      orderBy: vi.fn().mockReturnThis(),
      addOrderBy: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      getMany: vi.fn().mockResolvedValue([sampleScan]),
    };
    const countQueryBuilder = {
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      getCount: vi.fn().mockResolvedValue(1),
    };
    const deletedAt = new Date('2099-12-31T06:00:00.000Z');
    const scanHistoryRepo = {
      count: vi.fn()
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(0)
        .mockResolvedValueOnce(0),
      createQueryBuilder: vi.fn()
        .mockReturnValueOnce(countQueryBuilder)
        .mockReturnValueOnce(historyQueryBuilder),
      find: vi.fn().mockResolvedValue([{ ...sampleScan, deletedAt }]),
      findOne: vi.fn()
        .mockResolvedValueOnce(sampleScan)
        .mockResolvedValueOnce({ ...sampleScan, deletedAt })
        .mockResolvedValueOnce({ ...sampleScan, deletedAt }),
      softDelete: vi.fn().mockResolvedValue({ affected: 1 }),
      restore: vi.fn().mockResolvedValue({ affected: 1 }),
      delete: vi.fn().mockResolvedValue({ affected: 1 }),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      scanHistoryRepo as any,
    );

    const response = await service.getScanHistory({
      search: 'Deleted',
      eventId: 7,
      result: 'allowed',
      date: '2099-12-31',
      timeZone: 'Asia/Kolkata',
    });

    expect(response).toMatchObject({
      summary: {
        totalScanCount: 1,
        todayScanCount: 1,
        allowedScanCount: 1,
        repeatedScanCount: 0,
        filteredCount: 1,
      },
      records: [
        {
          id: 55,
          registrationId: null,
          registrationActive: false,
          attendeeName: 'Deleted Reg Visitor',
          eventName: 'Design Summit',
          passName: 'VIP Pass',
          scanResult: 'allowed',
        },
      ],
    });
    expect(historyQueryBuilder.andWhere).toHaveBeenCalledTimes(4);

    await expect(service.softDeleteScanHistoryRecord(55)).resolves.toEqual({ deleted: true });
    expect(scanHistoryRepo.softDelete).toHaveBeenCalledWith(55);

    await expect(service.getDeletedScanHistory()).resolves.toMatchObject([
      { id: 55, attendeeName: 'Deleted Reg Visitor', eventName: 'Design Summit', deletedAt },
    ]);

    await expect(service.restoreScanHistoryRecord(55)).resolves.toBeUndefined();
    expect(scanHistoryRepo.restore).toHaveBeenCalledWith(55);

    await expect(service.permanentlyDeleteScanHistoryRecord(55)).resolves.toBeUndefined();
    expect(scanHistoryRepo.delete).toHaveBeenCalledWith(55);
  });

  it('enforces booking state rules for drafts, upcoming windows, and manually closed events', async () => {
    const futureBookingFixture = makeRegistrationFixture({
      eventOverrides: {
        bookingMode: 'auto',
        bookingStartDate: '2099-08-01T10:00:00.000Z',
      },
    });
    await expect(
      futureBookingFixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Aarav',
          phone: '9876543210',
          selectedDate: '2099-09-10',
          quantity: 1,
        },
        42,
      ),
    ).rejects.toThrow('Booking opens on');

    const closedBookingFixture = makeRegistrationFixture({
      eventOverrides: {
        bookingMode: 'closed',
      },
    });
    await expect(
      closedBookingFixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Aarav',
          phone: '9876543210',
          selectedDate: '2099-09-10',
          quantity: 1,
        },
        42,
      ),
    ).rejects.toThrow('closed by the organizer');

    const draftFixture = makeRegistrationFixture({
      eventOverrides: {
        isPublished: false,
      },
    });
    draftFixture.eventRepo.find.mockResolvedValue([draftFixture.event]);
    await expect(draftFixture.service.getEvents({ includeUnpublished: false })).resolves.toEqual([]);
    await expect(draftFixture.service.getEvents({ includeUnpublished: true })).resolves.toMatchObject([
      { id: 7, bookingState: 'draft', canBook: false },
    ]);
    await expect(draftFixture.service.getEventById(7, { includeUnpublished: false })).rejects.toThrow('Event not found');
    await expect(draftFixture.service.getEventById(7, { includeUnpublished: true })).resolves.toMatchObject({
      id: 7,
      bookingState: 'draft',
    });
  });

  it('validates booking window timestamps when creating and updating events', async () => {
    const fixture = makeRegistrationFixture();
    await expect(
      fixture.service.createEvent({
        name: 'Summit',
        startDate: '2099-09-10T09:00:00.000Z',
        endDate: '2099-09-12T18:00:00.000Z',
        bookingStartDate: '2099-09-11T10:00:00.000Z',
        bookingEndDate: '2099-09-11T08:00:00.000Z',
      }),
    ).rejects.toThrow('Booking close time must be after the booking open time');

    await expect(
      fixture.service.updateEvent(7, {
        bookingEndDate: '2099-09-16T00:00:00.000Z',
      }),
    ).rejects.toThrow('Booking close time cannot be after the event end time');
  });

  it('rejects past dates and allows today or future dates on ongoing multi-day events', async () => {
    const now = new Date();
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const start = new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000);
    const end = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000);
    const toUtcDateKey = (date: Date) => date.toISOString().slice(0, 10);

    const fixture = makeRegistrationFixture({
      eventOverrides: {
        timeZone: 'UTC',
        startDate: start.toISOString(),
        endDate: end.toISOString(),
      },
    });

    await expect(
      fixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Past Visitor',
          email: 'past@example.com',
          phone: '9876543210',
          quantity: 1,
          selectedDate: toUtcDateKey(yesterday),
        },
        11,
      ),
    ).rejects.toThrow('cannot be in the past');

    await expect(
      fixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Invalid Calendar',
          email: 'invalid@example.com',
          phone: '9876543210',
          quantity: 1,
          selectedDate: '2099-02-31',
        },
        11,
      ),
    ).rejects.toThrow('Selected registration date must be valid');

    await expect(
      fixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Today Visitor',
          email: 'today@example.com',
          phone: '9876543210',
          quantity: 1,
          selectedDate: toUtcDateKey(now),
        },
        11,
      ),
    ).resolves.toMatchObject({ selectedDate: toUtcDateKey(now) });

    await expect(
      fixture.service.createRegistration(
        {
          eventId: 7,
          passId: 1,
          attendeeName: 'Tomorrow Visitor',
          email: 'tomorrow@example.com',
          phone: '9876543210',
          quantity: 1,
          selectedDate: toUtcDateKey(tomorrow),
        },
        11,
      ),
    ).resolves.toMatchObject({ selectedDate: toUtcDateKey(tomorrow) });
  });

  it('excludes and rejects already-ended time slots on the current day', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-18T14:30:00.000Z'));
      const endedSlot = {
        id: 21,
        eventId: 7,
        slotDate: '2026-12-18',
        startTime: '10:00:00',
        endTime: '12:00:00',
        bookedSlots: 0,
        isActive: true,
      };
      const upcomingSlot = {
        id: 22,
        eventId: 7,
        slotDate: '2026-12-18',
        startTime: '16:00:00',
        endTime: '18:00:00',
        bookedSlots: 0,
        isActive: true,
      };
      const fixture = makeRegistrationFixture({
        eventOverrides: {
          timeZone: 'UTC',
          timeSlotsEnabled: true,
          startDate: '2026-12-16T08:00:00.000Z',
          endDate: '2026-12-20T20:00:00.000Z',
        },
        timeSlot: endedSlot,
      });
      fixture.timeSlotRepo.find.mockResolvedValue([endedSlot, upcomingSlot]);

      const available = await fixture.service.getEventTimeSlots(7, '2026-12-18', 1);
      expect(available).toHaveLength(1);
      expect(available[0].id).toBe(22);

      await expect(
        fixture.service.createRegistration(
          {
            eventId: 7,
            passId: 1,
            timeSlotId: 21,
            attendeeName: 'Late Visitor',
            email: 'late@example.com',
            phone: '9876543210',
            quantity: 1,
            selectedDate: '2026-12-18',
          },
          5,
        ),
      ).rejects.toThrow('selected time slot has already ended');

      await expect(
        fixture.service.createEventTimeSlot(7, {
          slotDate: '2026-12-18',
          startTime: '11:00',
          endTime: '13:00',
        }),
      ).rejects.toThrow('end time cannot be in the past');
    } finally {
      vi.useRealTimers();
    }
  });

  it('prevents reducing pass capacity below already sold slots on normal events', async () => {
    const fixture = makeRegistrationFixture({
      passOverrides: { totalSlots: 50, soldSlots: 20 },
    });
    fixture.pass.event = fixture.event;

    await expect(
      fixture.service.updatePass(7, 1, { totalSlots: 15 }),
    ).rejects.toThrow('Total slots cannot be less than already sold slots (20)');
  });

  it('validates QR pass expiry using event timezone without false expiry on visit day', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-18T10:00:00.000Z'));
      const todayRegistration = {
        id: 61,
        qrToken: 'today-token',
        selectedDate: '2026-12-18',
        status: 'confirmed',
        isCheckedIn: false,
        scanCount: 0,
        attendeeName: 'Today Guest',
        quantity: 1,
        event: {
          id: 7,
          name: 'Multi-Day Expo',
          timeZone: 'America/New_York',
          endDate: new Date('2026-12-20T22:00:00.000Z'),
        },
      };
      const pastRegistration = {
        ...todayRegistration,
        id: 62,
        qrToken: 'past-token',
        selectedDate: '2026-12-17',
      };
      const registrationRepo = {
        findOne: vi.fn()
          .mockResolvedValueOnce(todayRegistration)
          .mockResolvedValueOnce(pastRegistration),
        save: vi.fn().mockImplementation(async (value) => value),
      };
      const service = new EventService(
        {} as any,
        {} as any,
        registrationRepo as any,
        {} as any,
      );

      await expect(service.verifyQr('today-token', 1)).resolves.toMatchObject({ valid: true });
      await expect(service.verifyQr('past-token', 1)).rejects.toThrow('Pass expired');
    } finally {
      vi.useRealTimers();
    }
  });

  it('isolates organizer event access, edits, and QR verification to owned events', async () => {
    const organizerA = {
      id: 10,
      email: 'orga@example.com',
      role: 'organizer' as const,
      permissions: {
        canCreateEvents: true,
        canPublishEvents: true,
        canUseTimeSlots: true,
        canUseDynamicPricing: true,
        canScanQr: true,
        canViewScanHistory: true,
        canDeleteRecords: true,
        canPermanentlyDelete: false,
        maxActiveEvents: null,
      },
    };
    const superAdmin = { id: 1, email: 'root@example.com', role: 'super_admin' as const };
    const foreignEvent = {
      id: 7,
      name: 'Foreign Event',
      organizerId: 20,
      isActive: true,
      isPublished: true,
      startDate: '2099-09-10T00:00:00.000Z',
      endDate: '2099-09-15T23:59:59.000Z',
    };
    const fixture = makeRegistrationFixture({ eventOverrides: foreignEvent });

    await expect(
      fixture.service.getEventById(7, { includeUnpublished: true, actor: organizerA }),
    ).rejects.toThrow('You do not have access to this event');

    await expect(
      fixture.service.updateEvent(7, { name: 'Hijacked' }, organizerA),
    ).rejects.toThrow('You do not have access to this event');

    // Super Admin can access and update any event
    await expect(
      fixture.service.getEventById(7, { includeUnpublished: true, actor: superAdmin }),
    ).resolves.toMatchObject({ id: 7, organizerId: 20 });

    // Organizer A cannot verify QR for Organizer B's event
    const foreignRegistration = {
      id: 88,
      qrToken: 'foreign-token',
      selectedDate: '2099-09-12',
      status: 'confirmed',
      isCheckedIn: false,
      scanCount: 0,
      attendeeName: 'Guest',
      quantity: 1,
      event: {
        id: 7,
        name: 'Foreign Event',
        organizerId: 20,
        endDate: new Date('2099-09-15T23:59:59.000Z'),
      },
    };
    const qrRegRepo = {
      findOne: vi.fn().mockResolvedValue(foreignRegistration),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const qrService = new EventService({} as any, {} as any, qrRegRepo as any, {} as any);
    await expect(
      qrService.verifyQr('foreign-token', organizerA.id, organizerA),
    ).rejects.toThrow('You do not have access to this event');
  });

  it('enforces organizer feature permissions and maxActiveEvents quota on event creation', async () => {
    const restrictedOrganizer = {
      id: 11,
      email: 'restricted@example.com',
      role: 'organizer' as const,
      permissions: {
        canCreateEvents: true,
        canPublishEvents: false,
        canUseTimeSlots: false,
        canUseDynamicPricing: false,
        canScanQr: true,
        canViewScanHistory: true,
        canDeleteRecords: false,
        canPermanentlyDelete: false,
        maxActiveEvents: 1,
      },
    };
    const eventRepo = {
      count: vi.fn().mockResolvedValue(1),
      find: vi.fn().mockResolvedValue([
        {
          id: 99,
          organizerId: 11,
          isActive: true,
          endDate: '2099-09-20T00:00:00.000Z',
        },
      ]),
      create: vi.fn((data) => ({ id: 101, ...data })),
      save: vi.fn().mockImplementation(async (v) => v),
    };
    const service = new EventService({} as any, {} as any, {} as any, eventRepo as any);

    await expect(
      service.createEvent(
        {
          name: 'Published Attempt',
          startDate: '2099-09-10T10:00:00.000Z',
          endDate: '2099-09-12T10:00:00.000Z',
          isPublished: true,
        },
        restrictedOrganizer,
      ),
    ).rejects.toThrow('not permitted to publish events');

    await expect(
      service.createEvent(
        {
          name: 'TimeSlot Attempt',
          startDate: '2099-09-10T10:00:00.000Z',
          endDate: '2099-09-12T10:00:00.000Z',
          isPublished: false,
          timeSlotsEnabled: true,
        },
        restrictedOrganizer,
      ),
    ).rejects.toThrow('time-slot');

    // 1 published active + 1 extra draft slot is allowed; a 3rd non-ended event is rejected
    const extraDraftCreated = await service.createEvent(
      {
        name: 'Extra Draft Allowed',
        startDate: '2099-09-10T10:00:00.000Z',
        endDate: '2099-09-12T10:00:00.000Z',
        isPublished: false,
      },
      restrictedOrganizer,
    );
    expect(extraDraftCreated.isPublished).toBe(false);

    eventRepo.find.mockResolvedValueOnce([
      {
        id: 1,
        organizerId: 11,
        isPublished: true,
        endDate: '2099-09-20T00:00:00.000Z',
      },
      {
        id: 101,
        organizerId: 11,
        isPublished: false,
        endDate: '2099-09-12T10:00:00.000Z',
      },
    ]);
    await expect(
      service.createEvent(
        {
          name: 'Quota Exceeded Attempt',
          startDate: '2099-09-10T10:00:00.000Z',
          endDate: '2099-09-12T10:00:00.000Z',
          isPublished: false,
        },
        restrictedOrganizer,
      ),
    ).rejects.toThrow('event quota (1 active published + 1 extra draft slot)');
  });

  it('allows super_admin to reassign an event to another active organizer', async () => {
    const eventRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 50,
        name: 'Summit',
        organizerId: 1,
        isActive: true,
        isPublished: true,
        startDate: '2099-09-10T10:00:00.000Z',
        endDate: '2099-09-12T10:00:00.000Z',
      }),
      save: vi.fn().mockImplementation(async (v) => v),
    };
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 25,
        email: 'neworg@example.com',
        firstName: 'New',
        lastName: 'Organizer',
        role: 'organizer',
        isActive: true,
      }),
    };
    const service = new EventService(
      {} as any,
      {} as any,
      {} as any,
      eventRepo as any,
      undefined,
      undefined,
      userRepo as any,
    );

    const result = await service.reassignEventOrganizer(50, 25);
    expect(result).toMatchObject({
      id: 50,
      organizerId: 25,
      organizer: { id: 25, email: 'neworg@example.com', name: 'New Organizer' },
    });
  });

  it('serializes public organizer contact/company details and event image URLs without private fields', async () => {
    const event = {
      id: 77,
      name: 'Design Summit',
      description: 'Annual design showcase',
      location: 'Bengaluru',
      isActive: true,
      isPublished: true,
      startDate: '2099-09-10T09:00:00.000Z',
      endDate: '2099-09-12T18:00:00.000Z',
      cardImageUrl: '/uploads/events/event-77-card-demo.jpg',
      bannerImageUrl: '/uploads/events/event-77-banner-demo.jpg',
      organizerId: 12,
      organizer: {
        id: 12,
        firstName: 'Asha',
        lastName: 'Patel',
        company: 'Sunrise Events',
        email: 'asha@sunrise.in',
        phone: '+919876543210',
        city: 'Bengaluru',
        password: 'hashed-secret-password',
        permissions: { canDeleteRecords: true },
      },
      passes: [],
      timeSlots: [],
    };
    const eventRepo = {
      update: vi.fn().mockResolvedValue({ affected: 0 }),
      find: vi.fn().mockResolvedValue([event]),
      findOne: vi.fn().mockResolvedValue(event),
    };
    const service = new EventService({} as any, {} as any, {} as any, eventRepo as any);

    const list = await service.getEvents({ includeUnpublished: false });
    expect(list[0]).toMatchObject({
      id: 77,
      cardImageUrl: '/uploads/events/event-77-card-demo.jpg',
      bannerImageUrl: '/uploads/events/event-77-banner-demo.jpg',
      organizer: {
        id: 12,
        name: 'Asha Patel',
        company: 'Sunrise Events',
        email: 'asha@sunrise.in',
        phone: '+919876543210',
        city: 'Bengaluru',
      },
    });
    expect((list[0].organizer as any).password).toBeUndefined();
    expect((list[0].organizer as any).permissions).toBeUndefined();
  });

  it('allows event creator and super_admin to upload/remove card and banner images on Cloudinary while blocking other organizers', async () => {
    const prevEnv = {
      CLOUDINARY_CLOUD_NAME: process.env.CLOUDINARY_CLOUD_NAME,
      CLOUDINARY_API_KEY: process.env.CLOUDINARY_API_KEY,
      CLOUDINARY_API_SECRET: process.env.CLOUDINARY_API_SECRET,
      CLOUDINARY_FOLDER: process.env.CLOUDINARY_FOLDER,
    };
    process.env.CLOUDINARY_CLOUD_NAME = 'demo-cloud';
    process.env.CLOUDINARY_API_KEY = '123456';
    process.env.CLOUDINARY_API_SECRET = 'test-secret';
    process.env.CLOUDINARY_FOLDER = 'visitorapp/events';

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/image/upload')) {
        const isCardCall = fetchMock.mock.calls.filter((c) => String(c[0]).endsWith('/image/upload')).length === 1;
        return new Response(
          JSON.stringify({
            secure_url: isCardCall
              ? 'https://res.cloudinary.com/demo-cloud/image/upload/v1700000001/visitorapp/events/event-80-card.jpg'
              : 'https://res.cloudinary.com/demo-cloud/image/upload/v1700000002/visitorapp/events/event-80-banner.webp',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/image/destroy')) {
        return new Response(JSON.stringify({ result: 'ok' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });

    try {
      const eventRecord = {
        id: 80,
        name: 'Media Expo',
        organizerId: 10,
        isActive: true,
        isPublished: true,
        startDate: '2099-09-10T09:00:00.000Z',
        endDate: '2099-09-12T18:00:00.000Z',
        cardImageUrl: null as string | null,
        bannerImageUrl: null as string | null,
        passes: [],
        timeSlots: [],
      };
      const eventRepo = {
        findOne: vi.fn().mockResolvedValue(eventRecord),
        save: vi.fn().mockImplementation(async (val) => val),
      };
      const service = new EventService({} as any, {} as any, {} as any, eventRepo as any);

      const owner = { id: 10, email: 'owner@example.com', role: 'organizer' as const };
      const otherOrganizer = { id: 20, email: 'other@example.com', role: 'organizer' as const };
      const superAdmin = { id: 1, email: 'root@example.com', role: 'super_admin' as const };
      const sampleFile = {
        buffer: Buffer.from('fake-image-bytes'),
        mimetype: 'image/jpeg',
        originalname: 'cover.jpg',
      };

      // Other organizer blocked BEFORE any Cloudinary upload call happens
      await expect(
        service.uploadEventImages(80, { cardImage: [sampleFile] }, otherOrganizer),
      ).rejects.toThrow('You do not have access to this event');
      expect(fetchMock).not.toHaveBeenCalled();

      // Owner uploads card image to Cloudinary
      const afterCard = await service.uploadEventImages(
        80,
        { cardImage: [sampleFile] },
        owner,
      );
      expect(afterCard.cardImageUrl).toBe(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1700000001/visitorapp/events/event-80-card.jpg',
      );
      expect(afterCard.bannerImageUrl).toBeNull();

      // Super Admin uploads banner image on organizer's event
      const afterBanner = await service.uploadEventImages(
        80,
        { bannerImage: [{ ...sampleFile, mimetype: 'image/webp', originalname: 'hero.webp' }] },
        superAdmin,
      );
      expect(afterBanner.cardImageUrl).toBe(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1700000001/visitorapp/events/event-80-card.jpg',
      );
      expect(afterBanner.bannerImageUrl).toBe(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1700000002/visitorapp/events/event-80-banner.webp',
      );

      // Remove card image triggers Cloudinary destroy
      const afterRemove = await service.removeEventImage(80, 'card', owner);
      expect(afterRemove.cardImageUrl).toBeNull();
      expect(afterRemove.bannerImageUrl).toBe(
        'https://res.cloudinary.com/demo-cloud/image/upload/v1700000002/visitorapp/events/event-80-banner.webp',
      );
      expect(
        fetchMock.mock.calls.some((call) => String(call[0]).endsWith('/image/destroy')),
      ).toBe(true);

      await expect(
        service.removeEventImage(80, 'invalid', superAdmin),
      ).rejects.toThrow('Image slot must be "card" or "banner"');
    } finally {
      fetchMock.mockRestore();
      for (const [key, value] of Object.entries(prevEnv)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it('resolves events and registrations by publicId as well as numeric id', async () => {
    const sampleEvent = {
      id: 42,
      publicId: 'EVT-7K9M2X',
      name: 'Design Summit',
      description: 'Annual conference',
      location: 'Bengaluru',
      startDate: '2099-09-10T10:00:00.000Z',
      endDate: '2099-09-12T18:00:00.000Z',
      isActive: true,
      isPublished: true,
      organizerId: 5,
      organizer: {
        id: 5,
        publicId: 'USR-5N8R3Q',
        email: 'host@example.com',
        firstName: 'Asha',
        lastName: 'Rao',
      },
      passes: [
        {
          id: 9,
          publicId: 'PAS-3C9T7B',
          name: 'General',
          price: 500,
          totalSlots: 50,
          soldSlots: 5,
          isActive: true,
        },
      ],
      timeSlots: [],
    };
    const sampleRegistration = {
      id: 101,
      publicId: 'REG-4P8W2N',
      eventId: 42,
      passId: 9,
      userId: 12,
      attendeeName: 'Kiran',
      email: 'kiran@example.com',
      phone: '9999999999',
      quantity: 2,
      amount: 1000,
      status: 'confirmed',
      selectedDate: '2099-09-10',
      event: sampleEvent,
      pass: sampleEvent.passes[0],
      user: { id: 12, publicId: 'USR-9M4K2H' },
    };

    const eventRepo = {
      findOne: vi.fn().mockImplementation(async ({ where }: any) => {
        if (where?.id === 42 || where?.publicId === 'EVT-7K9M2X') return sampleEvent;
        return null;
      }),
      update: vi.fn().mockResolvedValue({ affected: 0 }),
    };
    const passRepo = {
      find: vi.fn().mockResolvedValue([]),
    };
    const registrationRepo = {
      find: vi.fn().mockResolvedValue([sampleRegistration]),
      findOne: vi.fn().mockImplementation(async ({ where }: any) => {
        if (where?.id === 101 || where?.publicId === 'REG-4P8W2N') {
          return sampleRegistration;
        }
        return null;
      }),
    };
    const dataSource = {
      transaction: vi.fn().mockImplementation(async (callback: any) =>
        callback({
          getRepository: () => ({
            find: vi.fn().mockResolvedValue([]),
          }),
        }),
      ),
    };

    const service = new EventService(
      dataSource as any,
      passRepo as any,
      registrationRepo as any,
      eventRepo as any,
      {} as any,
    );

    const eventByPublicId = await service.getEventById('evt-7k9m2x');
    expect(eventByPublicId.id).toBe(42);
    expect(eventByPublicId.publicId).toBe('EVT-7K9M2X');
    expect(eventByPublicId.organizer?.publicId).toBe('USR-5N8R3Q');
    expect(eventByPublicId.passes[0].publicId).toBe('PAS-3C9T7B');

    const regByPublicId = await service.getRegistrationById('reg-4p8w2n');
    expect(regByPublicId.id).toBe(101);
    expect(regByPublicId.publicId).toBe('REG-4P8W2N');
    expect(regByPublicId.userPublicId).toBe('USR-9M4K2H');
    expect(regByPublicId.event.publicId).toBe('EVT-7K9M2X');
    expect(regByPublicId.pass.publicId).toBe('PAS-3C9T7B');

    const eventRegs = await service.findRegistrationsByEvent('EVT-7K9M2X');
    expect(eventRegs).toHaveLength(1);
    expect(eventRegs[0].publicId).toBe('REG-4P8W2N');
  });

  it('enforces Event-Locked Gate Mode, strict date/slot checks, Booking ID lookup, and gate_staff scoping', async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-18T08:00:00.000Z'));

      const registration = {
        id: 200,
        publicId: 'REG-8M4N2P',
        eventId: 10,
        passId: 4,
        qrToken: 'gate-token-1',
        attendeeName: 'Meera Nair',
        email: 'meera@example.com',
        phone: '9876543210',
        quantity: 2,
        status: 'confirmed',
        isCheckedIn: false,
        scanCount: 0,
        selectedDate: '2026-12-19',
        slotStartTimeSnapshot: '11:00:00',
        slotEndTimeSnapshot: '12:00:00',
        event: {
          id: 10,
          publicId: 'EVT-9K3P5W',
          name: 'Music Fest',
          organizerId: 5,
          timeZone: 'UTC',
          endDate: new Date('2026-12-20T22:00:00.000Z'),
        },
        pass: { id: 4, publicId: 'PAS-2B6V8C', name: 'VIP' },
      };

      const eventRepo = {
        findOne: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where?.id === 99) return { id: 99, name: 'Other Summit' };
          if (where?.id === 10) return registration.event;
          return null;
        }),
      };
      const registrationRepo = {
        findOne: vi.fn().mockResolvedValue(registration),
        save: vi.fn().mockImplementation(async (val) => val),
        find: vi.fn().mockResolvedValue([
          { ...registration, isCheckedIn: true },
          { ...registration, id: 201, isCheckedIn: false, quantity: 3 },
        ]),
      };
      const scanHistoryRepo = {
        create: vi.fn((val) => val),
        save: vi.fn().mockImplementation(async (val) => ({
          id: 501,
          publicId: 'SCN-4Q7W2N',
          scannedAt: new Date(),
          ...val,
        })),
      };

      const service = new EventService(
        {} as any,
        {} as any,
        registrationRepo as any,
        eventRepo as any,
        {} as any,
        scanHistoryRepo as any,
      );

      // 1. Gate staff NOT assigned to event 10 is blocked
      const unassignedStaff = {
        id: 30,
        email: 'gate@example.com',
        role: 'gate_staff' as const,
        permissions: {
          canScanQr: true,
          canViewScanHistory: true,
          assignedEventIds: [99],
        } as any,
      };
      await expect(
        service.verifyQr('REG-8M4N2P', unassignedStaff.id, unassignedStaff),
      ).rejects.toThrow('not assigned to this event');

      // 2. Event-locked mode rejects wrong event cleanly and logs rejected attempt
      const assignedStaff = {
        ...unassignedStaff,
        permissions: { ...unassignedStaff.permissions, assignedEventIds: [10, 99] },
      };
      const wrongEventResult = await service.verifyQr('REG-8M4N2P', assignedStaff.id, assignedStaff, {
        expectedEventId: 99,
        verificationMethod: 'booking_code',
      });
      expect(wrongEventResult).toMatchObject({
        valid: false,
        rejected: true,
        failureReason: 'wrong_event',
      });

      // 3. Strict schedule check rejects future visit date
      const futureDateResult = await service.verifyQr('REG-8M4N2P', assignedStaff.id, assignedStaff, {
        expectedEventId: 10,
        strictScheduleCheck: true,
      });
      expect(futureDateResult).toMatchObject({
        valid: false,
        rejected: true,
        failureReason: 'future_date',
      });

      // 4. Strict schedule check rejects early arrival (>30 min before slot start)
      registration.selectedDate = '2026-12-18';
      const tooEarlyResult = await service.verifyQr('REG-8M4N2P', assignedStaff.id, assignedStaff, {
        expectedEventId: 10,
        strictScheduleCheck: true,
        earlyGraceMinutes: 30,
      });
      expect(tooEarlyResult).toMatchObject({
        valid: false,
        rejected: true,
        failureReason: 'too_early',
      });

      // 5. Within 30 min grace window succeeds via Booking ID
      vi.setSystemTime(new Date('2026-12-18T10:40:00.000Z'));
      const allowedResult = await service.verifyQr('REG-8M4N2P', assignedStaff.id, assignedStaff, {
        expectedEventId: 10,
        strictScheduleCheck: true,
        earlyGraceMinutes: 30,
        verificationMethod: 'booking_code',
      });
      expect(allowedResult).toMatchObject({
        valid: true,
        registrationPublicId: 'REG-8M4N2P',
      });

      // 6. Check-in progress calculates attendee ratio
      const progress = await service.getCheckInProgress({ eventId: 10 }, assignedStaff);
      expect(progress).toMatchObject({
        totalConfirmedRegistrations: 2,
        checkedInRegistrations: 1,
        totalExpectedAttendees: 5,
        checkedInAttendees: 2,
        checkInPercent: 40,
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('writes scan history on the transaction manager connection to avoid FOR UPDATE FK deadlocks', async () => {
    const registration = {
      id: 301,
      publicId: 'REG-3A5B7C',
      eventId: 12,
      passId: 6,
      qrToken: 'tx-lock-token',
      attendeeName: 'Priya',
      quantity: 1,
      status: 'confirmed',
      isCheckedIn: false,
      scanCount: 0,
      selectedDate: '2099-12-31',
      event: { id: 12, name: 'Tech Conf', timeZone: 'UTC', endDate: new Date('2099-12-31T23:59:00Z') },
      pass: { id: 6, name: 'General' },
    };

    const txRegRepo = {
      findOne: vi.fn().mockResolvedValue(registration),
      save: vi.fn().mockImplementation(async (val) => val),
    };
    const txScanRepo = {
      create: vi.fn((val) => val),
      save: vi.fn().mockImplementation(async (val) => ({ id: 900, publicId: 'SCN-9X8Y7Z', scannedAt: new Date(), ...val })),
    };
    const outerScanRepo = {
      create: vi.fn((val) => val),
      save: vi.fn().mockImplementation(async (val) => ({ id: 901, ...val })),
    };
    const dataSource = {
      transaction: vi.fn().mockImplementation(async (cb: any) =>
        cb({
          getRepository: (entity: any) =>
            entity?.name === 'QrScanHistory' ? txScanRepo : txRegRepo,
        }),
      ),
    };

    const service = new EventService(
      dataSource as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      outerScanRepo as any,
    );

    const allowed = await service.verifyQr('tx-lock-token', 1);
    expect(allowed).toMatchObject({ valid: true, scanPublicId: 'SCN-9X8Y7Z' });
    expect(txScanRepo.save).toHaveBeenCalledTimes(1);
    expect(outerScanRepo.save).not.toHaveBeenCalled();

    // Thrown rejection writes audit on outer repo only AFTER transaction exits
    txRegRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.verifyQr('bad-token', 1)).rejects.toThrow('Invalid QR code');
    expect(outerScanRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ scanResult: 'rejected', failureReason: 'invalid_token' }),
    );
  });

  it('requires valid organizer password to enable Sponsors & Guests and enforces feature gate on highlight CRUD', async () => {
    const bcryptMod = await import('bcrypt');
    const hashedPassword = await bcryptMod.default.hash('SecretOrg#2026', 4);
    const organizerActor = { id: 15, email: 'org15@example.com', role: 'organizer' as const };
    const otherOrganizer = { id: 16, email: 'org16@example.com', role: 'organizer' as const };

    const eventRecord: any = {
      id: 42,
      publicId: 'EVT-42ABCD',
      name: 'Annual Tech Summit',
      organizerId: 15,
      isActive: true,
      isPublished: true,
      highlightsEnabled: false,
      startDate: new Date('2099-05-10T09:00:00.000Z'),
      endDate: new Date('2099-05-11T18:00:00.000Z'),
      passes: [],
      timeSlots: [],
      highlights: [],
    };
    const storedHighlights: any[] = [];
    let nextHighlightId = 1;

    const eventRepo = {
      findOne: vi.fn().mockResolvedValue(eventRecord),
      save: vi.fn().mockImplementation(async (val) => Object.assign(eventRecord, val)),
      update: vi.fn().mockResolvedValue(undefined),
    };
    const userRepo = {
      findOne: vi.fn().mockImplementation(async ({ where }: any) =>
        where?.id === 15
          ? { id: 15, email: 'org15@example.com', password: hashedPassword, isActive: true }
          : null,
      ),
    };
    const highlightRepo = {
      find: vi.fn().mockImplementation(async () => [...storedHighlights]),
      findOne: vi.fn().mockImplementation(async ({ where }: any) =>
        storedHighlights.find((h) => h.id === where?.id && h.eventId === where?.eventId) ?? null,
      ),
      count: vi.fn().mockImplementation(async () => storedHighlights.length),
      create: vi.fn((val) => ({ id: nextHighlightId++, publicId: `GST-AAA22${nextHighlightId}`, ...val })),
      save: vi.fn().mockImplementation(async (val) => {
        const idx = storedHighlights.findIndex((h) => h.id === val.id);
        if (idx >= 0) storedHighlights[idx] = val;
        else storedHighlights.push(val);
        eventRecord.highlights = [...storedHighlights];
        return val;
      }),
      remove: vi.fn().mockImplementation(async (val) => {
        const idx = storedHighlights.findIndex((h) => h.id === val.id);
        if (idx >= 0) storedHighlights.splice(idx, 1);
        eventRecord.highlights = [...storedHighlights];
      }),
    };

    const mockDataSource = {
      transaction: vi.fn().mockImplementation(async (cb: any) =>
        cb({
          getRepository: () => ({
            find: vi.fn().mockResolvedValue([]),
            findOne: vi.fn().mockResolvedValue(null),
            save: vi.fn().mockImplementation(async (val) => val),
          }),
        }),
      ),
    };

    const service = new EventService(
      mockDataSource as any,
      {} as any,
      { find: vi.fn().mockResolvedValue([]), count: vi.fn().mockResolvedValue(0) } as any,
      eventRepo as any,
      {} as any,
      undefined,
      userRepo as any,
      highlightRepo as any,
    );

    // 1. Adding a highlight fails before feature is enabled
    await expect(
      service.createEventHighlight(42, { category: 'sponsor', name: 'Acme Corp' }, organizerActor),
    ).rejects.toThrow('Enable the Sponsors & Guests feature');

    // 2. Raw updateEvent cannot bypass password check to enable highlightsEnabled
    await service.updateEvent(42, { name: 'Annual Tech Summit', highlightsEnabled: true } as any, organizerActor);
    expect(eventRecord.highlightsEnabled).toBe(false);

    // 3. Wrong password is rejected
    await expect(
      service.toggleEventHighlightsFeature(42, { enabled: true, password: 'WrongPassword' }, organizerActor),
    ).rejects.toThrow('Incorrect account password');
    expect(eventRecord.highlightsEnabled).toBe(false);

    // 4. Another organizer cannot toggle this event
    await expect(
      service.toggleEventHighlightsFeature(42, { enabled: true, password: 'SecretOrg#2026' }, otherOrganizer),
    ).rejects.toThrow('You do not have access to this event');

    // 5. Valid password enables feature
    const enabledSummary = await service.toggleEventHighlightsFeature(
      42,
      { enabled: true, password: 'SecretOrg#2026' },
      organizerActor,
    );
    expect(enabledSummary.highlightsEnabled).toBe(true);

    // 6. Creating sponsor + chief guest succeeds
    const sponsor = await service.createEventHighlight(
      42,
      { category: 'sponsor', name: 'Acme Cloud', roleTitle: 'Title Sponsor', description: 'Cloud partner' },
      organizerActor,
    );
    expect(sponsor).toMatchObject({ category: 'sponsor', name: 'Acme Cloud', roleTitle: 'Title Sponsor' });

    const inactiveGuest = await service.createEventHighlight(
      42,
      { category: 'chief_guest', name: 'Hidden VIP', isActive: false },
      organizerActor,
    );
    expect(inactiveGuest.isActive).toBe(false);

    // 7. Public event details returns ONLY active highlights when enabled
    const publicEvent = await service.getEventById(42, { includeUnpublished: false });
    expect(publicEvent.highlightsEnabled).toBe(true);
    expect(publicEvent.highlights).toHaveLength(1);
    expect(publicEvent.highlights[0].name).toBe('Acme Cloud');

    // 8. Disabling feature hides highlights from public event details without losing stored entries
    await service.toggleEventHighlightsFeature(42, { enabled: false }, organizerActor);
    const disabledPublicEvent = await service.getEventById(42, { includeUnpublished: false });
    expect(disabledPublicEvent.highlightsEnabled).toBe(false);
    expect(disabledPublicEvent.highlights).toHaveLength(0);
    expect(storedHighlights).toHaveLength(2);

    // 9. Ended events cannot toggle Sponsors & Guests or add/edit/delete entries, but can still be read
    eventRecord.highlightsEnabled = true;
    eventRecord.startDate = new Date('2020-05-10T09:00:00.000Z');
    eventRecord.endDate = new Date('2020-05-11T18:00:00.000Z');
    await expect(
      service.toggleEventHighlightsFeature(42, { enabled: true, password: 'SecretOrg#2026' }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.createEventHighlight(42, { category: 'sponsor', name: 'Late Sponsor' }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.updateEventHighlight(42, sponsor.id, { name: 'Edited' }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.deleteEventHighlight(42, sponsor.id, organizerActor),
    ).rejects.toThrow('event has already ended');
    const archivedList = await service.getEventHighlights(42, organizerActor);
    expect(archivedList.items).toHaveLength(2);
  });

  it('includes phone and check-in status in getAllRegistrations and computes per-event analytics on admin getEventById', async () => {
    const organizerActor: any = { id: 10, role: 'organizer', permissions: { canCreateEvents: true } };
    const eventRecord: any = {
      id: 21,
      publicId: 'EVT-TEST21',
      name: 'Expo 2099',
      startDate: new Date('2099-06-01T09:00:00.000Z'),
      endDate: new Date('2099-06-03T18:00:00.000Z'),
      isPublished: true,
      isActive: true,
      organizerId: 10,
      passes: [{ id: 1, name: 'Standard', price: 200, totalSlots: 50, soldSlots: 3, isActive: true }],
      timeSlots: [],
      highlights: [],
    };
    const regs = [
      {
        id: 1,
        publicId: 'REG-AAA111',
        attendeeName: 'Riya Shah',
        email: 'riya@example.com',
        phone: '+919876543210',
        quantity: 2,
        amount: 400,
        status: 'confirmed',
        isCheckedIn: true,
        scanCount: 1,
        selectedDate: '2099-06-01',
        eventId: 21,
        event: eventRecord,
        pass: eventRecord.passes[0],
        eventNameSnapshot: 'Expo 2099',
        passNameSnapshot: 'Standard',
        passPriceSnapshot: '200',
      },
      {
        id: 2,
        publicId: 'REG-BBB222',
        attendeeName: 'Kabir Mehta',
        email: 'kabir@example.com',
        phone: '+919800001111',
        quantity: 1,
        amount: 200,
        status: 'pending',
        isCheckedIn: false,
        scanCount: 0,
        selectedDate: '2099-06-02',
        eventId: 21,
        event: eventRecord,
        pass: eventRecord.passes[0],
        eventNameSnapshot: 'Expo 2099',
        passNameSnapshot: 'Standard',
        passPriceSnapshot: '200',
      },
    ];
    const eventRepo = {
      find: vi.fn().mockResolvedValue([eventRecord]),
      findOne: vi.fn().mockResolvedValue(eventRecord),
      update: vi.fn().mockResolvedValue({ affected: 0 }),
    };
    const passRepo = {
      find: vi.fn().mockResolvedValue([]),
    };
    const regRepo = {
      find: vi.fn().mockResolvedValue(regs),
    };
    const mockDataSource = {
      transaction: vi.fn().mockImplementation(async (cb: any) =>
        cb({
          getRepository: () => ({
            find: vi.fn().mockResolvedValue([]),
            save: vi.fn(),
          }),
        }),
      ),
    };

    const service = new EventService(
      mockDataSource as any,
      passRepo as any,
      regRepo as any,
      eventRepo as any,
      {} as any,
    );

    const allRegs = await service.getAllRegistrations(organizerActor);
    expect(allRegs[0]).toMatchObject({
      phone: '+919876543210',
      isCheckedIn: true,
      scanCount: 1,
    });
    expect(allRegs[1]).toMatchObject({
      phone: '+919800001111',
      isCheckedIn: false,
      scanCount: 0,
    });

    const detail = await service.getEventById(21, { includeUnpublished: true, actor: organizerActor });
    expect((detail as any).analytics).toEqual({
      confirmedRegistrations: 1,
      pendingRegistrations: 1,
      cancelledRegistrations: 0,
      confirmedRevenue: 400,
      expectedAttendees: 2,
      checkedInRegistrations: 1,
      partialCheckInRegistrations: 0,
      checkedInAttendees: 2,
    });
  });

  it('locks ended-event mutations for organizers while supporting duplicateEvent, pause pass, quota on restore, and bulk time slots', async () => {
    const organizerActor: any = {
      id: 15,
      role: 'organizer',
      permissions: {
        canCreateEvents: true,
        canPublishEvents: true,
        canUseTimeSlots: true,
        canUseDynamicPricing: true,
        maxActiveEvents: 2,
      },
    };
    const endedEvent: any = {
      id: 30,
      publicId: 'EVT-ENDED1',
      name: 'Past Summit',
      description: 'Archived summit',
      location: 'Mumbai',
      startDate: new Date('2020-01-10T09:00:00.000Z'),
      endDate: new Date('2020-01-10T18:00:00.000Z'),
      isActive: false,
      isPublished: true,
      timeSlotsEnabled: true,
      dynamicPricingEnabled: false,
      timeZone: 'UTC',
      organizerId: 15,
      passes: [
        { id: 301, eventId: 30, name: 'General', description: 'Entry', price: 150, totalSlots: 100, soldSlots: 40, isActive: true },
      ],
      timeSlots: [],
      highlights: [],
    };
    const futureEvent: any = {
      id: 31,
      publicId: 'EVT-FUT001',
      name: 'Future Summit',
      description: 'Upcoming summit',
      location: 'Pune',
      startDate: new Date('2099-08-10T09:00:00.000Z'),
      endDate: new Date('2099-08-11T18:00:00.000Z'),
      isActive: true,
      isPublished: false,
      timeSlotsEnabled: true,
      dynamicPricingEnabled: false,
      timeZone: 'UTC',
      organizerId: 15,
      passes: [],
      timeSlots: [],
      highlights: [],
    };

    const createdEvents: any[] = [endedEvent, futureEvent];
    const createdPasses: any[] = [...endedEvent.passes];
    const createdSlots: any[] = [
      { id: 1, eventId: 31, slotDate: '2099-08-10', startTime: '10:00', endTime: '11:00', isActive: true, bookedSlots: 0 },
    ];

    const eventRepo: any = {
      find: vi.fn().mockImplementation(async () => createdEvents.filter((e) => !e.deletedAt)),
      findOne: vi.fn().mockImplementation(async ({ where }: any) => {
        const id = where?.id;
        return createdEvents.find((e) => e.id === id) ?? null;
      }),
      create: vi.fn((val) => ({ ...val })),
      save: vi.fn().mockImplementation(async (val) => {
        if (!val.id) {
          val.id = 99;
          val.publicId = 'EVT-CLONE1';
          val.passes = [];
          val.timeSlots = [];
          val.highlights = [];
          createdEvents.push(val);
        }
        return val;
      }),
      restore: vi.fn(),
      update: vi.fn().mockResolvedValue({ affected: 0 }),
    };
    const passRepo: any = {
      find: vi.fn().mockResolvedValue([]),
      findOne: vi.fn().mockImplementation(async ({ where }: any) => {
        const found = createdPasses.find((p) => p.id === where?.id);
        return found ? { ...found, event: createdEvents.find((e) => e.id === found.eventId) } : null;
      }),
      create: vi.fn((val) => ({ ...val })),
      save: vi.fn().mockImplementation(async (val) => {
        if (!val.id) {
          val.id = createdPasses.length + 400;
          createdPasses.push(val);
          const parent = createdEvents.find((e) => e.id === val.eventId);
          if (parent) parent.passes = [...(parent.passes ?? []), val];
        }
        return val;
      }),
    };
    const slotRepo: any = {
      find: vi.fn().mockImplementation(async ({ where }: any) =>
        createdSlots.filter((s) => s.eventId === where?.eventId && s.isActive),
      ),
      create: vi.fn((val) => ({ ...val })),
      save: vi.fn().mockImplementation(async (val) => {
        if (Array.isArray(val)) {
          return val.map((item, idx) => {
            const saved = { id: 500 + idx, ...item };
            createdSlots.push(saved);
            return saved;
          });
        }
        return val;
      }),
    };
    const regRepo: any = {
      find: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    const mockDataSource: any = {
      transaction: vi.fn().mockImplementation(async (cb: any) =>
        cb({
          getRepository: (entity: any) => {
            if (entity === EventEntity) return eventRepo;
            if (entity === EventPass) return passRepo;
            if (entity === EventTimeSlot) return slotRepo;
            return regRepo;
          },
        }),
      ),
    };

    const service = new EventService(
      mockDataSource,
      passRepo,
      regRepo,
      eventRepo,
      slotRepo,
    );

    // 1. Ended event is locked for organizer mutations
    await expect(
      service.createPass(30, { name: 'VIP', description: 'Late', price: 500, totalSlots: 10 }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.updatePass(30, 301, { isActive: false }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.createEventTimeSlot(30, { slotDate: '2020-01-10', startTime: '10:00', endTime: '11:00' }, organizerActor),
    ).rejects.toThrow('event has already ended');
    await expect(
      service.updateEvent(30, { name: 'Renamed Past Summit' }, organizerActor),
    ).rejects.toThrow('event has already ended');

    // 2. Duplicate ended event creates an unpublished draft with cloned passes (0 soldSlots)
    const duplicated = await service.duplicateEvent(30, organizerActor);
    expect(duplicated.name).toBe('Past Summit (Copy)');
    expect(duplicated.isPublished).toBe(false);
    expect(duplicated.passes).toHaveLength(1);
    expect(duplicated.passes[0]).toMatchObject({ name: 'General', soldSlots: 0, isActive: true });

    // 3. Restoring a deleted active event respects published + 1 draft quota (maxActiveEvents=2 => max 3 total non-ended)
    const extraPublishedActive: any = {
      id: 33,
      name: 'Live Event 33',
      startDate: new Date('2099-08-15T09:00:00.000Z'),
      endDate: new Date('2099-08-16T18:00:00.000Z'),
      isPublished: true,
      organizerId: 15,
    };
    createdEvents.push(extraPublishedActive);
    const deletedActiveEvent: any = {
      id: 32,
      name: 'Deleted Upcoming',
      startDate: new Date('2099-09-01T09:00:00.000Z'),
      endDate: new Date('2099-09-02T18:00:00.000Z'),
      isPublished: true,
      organizerId: 15,
      deletedAt: new Date(),
    };
    createdEvents.push(deletedActiveEvent);
    await expect(service.restoreEvent(32, organizerActor)).rejects.toThrow(
      'event quota (2 active published + 1 extra draft slot)',
    );

    // 4. Bulk time slots generates non-overlapping future slots and skips overlapping 10:00-11:00
    const bulkResult = await service.bulkCreateEventTimeSlots(
      31,
      {
        startDate: '2099-08-10',
        endDate: '2099-08-10',
        dayStartTime: '09:00',
        dayEndTime: '13:00',
        durationMinutes: 60,
        breakMinutes: 0,
      },
      organizerActor,
    );
    expect(bulkResult.createdCount).toBe(3);
    expect(bulkResult.skippedCount).toBe(1);
    expect(bulkResult.slots.map((s) => `${s.startTime}-${s.endTime}`)).toEqual([
      '09:00-10:00',
      '11:00-12:00',
      '12:00-13:00',
    ]);
  });

  it('enforces published non-ended quota plus 1 extra draft slot and excludes ended events', async () => {
    const organizerActor: any = {
      id: 50,
      role: 'organizer',
      permissions: {
        canCreateEvents: true,
        canPublishEvents: true,
        maxActiveEvents: 1,
      },
    };
    const storedEvents: any[] = [
      {
        id: 1,
        name: 'Ended Event (Free)',
        startDate: new Date('2020-01-01T09:00:00.000Z'),
        endDate: new Date('2020-01-02T18:00:00.000Z'),
        isPublished: true,
        organizerId: 50,
      },
      {
        id: 2,
        name: 'Published Active Event',
        startDate: new Date('2099-06-01T09:00:00.000Z'),
        endDate: new Date('2099-06-02T18:00:00.000Z'),
        isPublished: true,
        organizerId: 50,
      },
    ];
    const eventRepo: any = {
      find: vi.fn().mockImplementation(async () => storedEvents),
      findOne: vi.fn().mockImplementation(async ({ where }: any) =>
        storedEvents.find((e) => e.id === where?.id) ?? null,
      ),
      create: vi.fn((val) => ({ ...val })),
      save: vi.fn().mockImplementation(async (val) => {
        if (!val.id) {
          val.id = storedEvents.length + 1;
          storedEvents.push(val);
        }
        return val;
      }),
    };
    const userRepo: any = {
      findOne: vi.fn().mockResolvedValue({
        id: 50,
        role: 'organizer',
        permissions: organizerActor.permissions,
      }),
    };
    const mockDataSource: any = {
      transaction: vi.fn().mockImplementation(async (cb: any) =>
        cb({
          getRepository: (entity: any) => (entity === EventEntity ? eventRepo : userRepo),
        }),
      ),
    };
    const service = new EventService(
      mockDataSource,
      {} as any,
      {} as any,
      eventRepo,
      {} as any,
      undefined,
      userRepo,
    );

    // At 1/1 published + 0/1 draft: creating a 2nd published event is blocked
    await expect(
      service.createEvent(
        {
          name: 'Second Published',
          startDate: '2099-07-01T10:00:00.000Z',
          endDate: '2099-07-01T18:00:00.000Z',
          isPublished: true,
        } as any,
        organizerActor,
      ),
    ).rejects.toThrow('active published event limit (1)');

    // Creating 1 extra unpublished draft SUCCEEDS!
    const extraDraft = await service.createEvent(
      {
        name: 'Extra Draft Event',
        startDate: '2099-07-10T10:00:00.000Z',
        endDate: '2099-07-10T18:00:00.000Z',
        isPublished: false,
      } as any,
      organizerActor,
    );
    expect(extraDraft.isPublished).toBe(false);

    // Publishing that draft while at 1/1 published is blocked
    await expect(
      service.updateEvent(extraDraft.id, { isPublished: true }, organizerActor),
    ).rejects.toThrow('active published event limit (1)');

    // Creating a 2nd draft (total would be 3 > 1+1) is blocked
    await expect(
      service.createEvent(
        {
          name: 'Overflow Draft',
          startDate: '2099-07-15T10:00:00.000Z',
          endDate: '2099-07-15T18:00:00.000Z',
          isPublished: false,
        } as any,
        organizerActor,
      ),
    ).rejects.toThrow('1 active published + 1 extra draft slot');
  });
});
