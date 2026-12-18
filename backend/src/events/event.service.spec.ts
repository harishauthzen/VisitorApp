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
        .mockResolvedValueOnce(9)
        .mockResolvedValueOnce(3),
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
      allowedScanCount: 9,
      repeatedScanCount: 3,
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
      getCount: vi.fn().mockResolvedValue(1),
    };
    const deletedAt = new Date('2099-12-31T06:00:00.000Z');
    const scanHistoryRepo = {
      count: vi.fn()
        .mockResolvedValueOnce(1)
        .mockResolvedValueOnce(1)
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
});
