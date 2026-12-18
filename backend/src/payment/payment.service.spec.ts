import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { PaymentService } from './payment.service.js';

describe('PaymentService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('does not confirm a pending registration through the demo flow in production', async () => {
    vi.stubEnv('NODE_ENV', 'production');
    const registrationRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 5, userId: 7, status: 'pending' }),
      save: vi.fn(),
      manager: { transaction: vi.fn() },
    };
    const eventService = { expirePendingRegistrations: vi.fn().mockResolvedValue(0) };
    const service = new PaymentService(registrationRepository as any, eventService as any);

    await expect(
      service.createPayment({ id: 5, userId: 7 } as any, 7),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(registrationRepository.save).not.toHaveBeenCalled();
  });

  it('preserves demo payment confirmation outside production', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const registration = {
      id: 5,
      userId: 7,
      status: 'pending',
      holdExpiresAt: new Date(Date.now() + 60_000),
    };
    const registrationRepository = {
      findOne: vi.fn().mockResolvedValue(registration),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const manager = {
      getRepository: vi.fn().mockReturnValue(registrationRepository),
    };
    registrationRepository.manager = {
      transaction: vi.fn((callback) => callback(manager)),
    };
    const eventService = { expirePendingRegistrations: vi.fn().mockResolvedValue(0) };
    const service = new PaymentService(registrationRepository as any, eventService as any);

    await expect(
      service.createPayment({ id: 5, userId: 7 } as any, 7),
    ).resolves.toMatchObject({
      message: 'Payment confirmed successfully',
      paymentDetails: { status: 'confirmed' },
    });
    expect(registrationRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'confirmed' }),
    );
  });

  it('does not accept payment for a cancelled pending hold', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const registrationRepository = {
      findOne: vi.fn().mockResolvedValue({ id: 5, userId: 7, status: 'cancelled' }),
      save: vi.fn(),
    };
    const manager = { getRepository: vi.fn().mockReturnValue(registrationRepository) };
    registrationRepository.manager = {
      transaction: vi.fn((callback) => callback(manager)),
    };
    const eventService = { expirePendingRegistrations: vi.fn().mockResolvedValue(0) };
    const service = new PaymentService(registrationRepository as any, eventService as any);

    await expect(
      service.createPayment({ id: 5, userId: 7 } as any, 7),
    ).rejects.toThrow('This registration is no longer payable');
    expect(registrationRepository.save).not.toHaveBeenCalled();
  });

  it('does not confirm payment after the reservation hold has expired', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const registrationRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 5,
        userId: 7,
        status: 'pending',
        holdExpiresAt: new Date(Date.now() - 1),
      }),
      save: vi.fn(),
    };
    const manager = { getRepository: vi.fn().mockReturnValue(registrationRepository) };
    registrationRepository.manager = {
      transaction: vi.fn((callback) => callback(manager)),
    };
    const eventService = { expirePendingRegistrations: vi.fn().mockResolvedValue(1) };
    const service = new PaymentService(registrationRepository as any, eventService as any);

    await expect(
      service.createPayment({ id: 5, userId: 7 } as any, 7),
    ).rejects.toThrow('reservation hold expired');
    expect(registrationRepository.save).not.toHaveBeenCalled();
  });

  it('rejects payment when the event has already ended or visit date has passed', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const endedEventRegistration = {
      id: 6,
      userId: 7,
      eventId: 10,
      status: 'pending',
      selectedDate: '2026-01-01',
      holdExpiresAt: new Date(Date.now() + 60_000),
    };
    const registrationRepository = {
      findOne: vi.fn().mockResolvedValue(endedEventRegistration),
      save: vi.fn(),
    };
    const eventRepository = {
      findOne: vi.fn().mockResolvedValue({
        id: 10,
        timeZone: 'UTC',
        endDate: new Date(Date.now() - 60_000),
      }),
    };
    const manager = {
      getRepository: vi.fn((entity) =>
        entity?.name === 'EventEntity' ? eventRepository : registrationRepository,
      ),
    };
    registrationRepository.manager = {
      transaction: vi.fn((callback) => callback(manager)),
    };
    const eventService = { expirePendingRegistrations: vi.fn().mockResolvedValue(0) };
    const service = new PaymentService(registrationRepository as any, eventService as any);

    await expect(
      service.createPayment({ id: 6, userId: 7 } as any, 7),
    ).rejects.toThrow('already ended');
    expect(registrationRepository.save).not.toHaveBeenCalled();
  });
});
