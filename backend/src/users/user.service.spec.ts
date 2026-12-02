import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './user.service.js';

describe('UsersService', () => {
  it('updates profile details without returning the password hash', async () => {
    const user = {
      id: 4,
      email: 'user@example.com',
      phone: '+1234567890',
      password: 'stored-hash',
      firstName: 'Ada',
      lastName: 'Lovelace',
      gender: 'Female',
      city: 'London',
      company: 'Analytical Engines',
    };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const service = new UsersService(userRepository as any, {} as any);

    const result = await service.addDetails(4, {
      firstName: 'Ada',
      lastName: 'Lovelace',
      gender: 'Female',
      city: 'London',
      company: 'Analytical Engines',
    });

    expect(result).toEqual({
      id: 4,
      email: 'user@example.com',
      phone: '+1234567890',
      firstName: 'Ada',
      lastName: 'Lovelace',
      gender: 'Female',
      city: 'London',
      company: 'Analytical Engines',
    });
    expect(result).not.toHaveProperty('password');
  });

  it('returns qrToken and event location only for confirmed registration details', async () => {
    const registrationRepository = {
      findOne: vi.fn()
        .mockResolvedValueOnce({
          id: 11,
          eventId: 3,
          userId: 4,
          attendeeName: 'Ada Lovelace',
          email: 'user@example.com',
          phone: '9876543210',
          amount: 500,
          selectedDate: '2099-09-12',
          slotStartTimeSnapshot: '10:00',
          slotEndTimeSnapshot: '11:00',
          status: 'confirmed',
          quantity: 2,
          qrToken: 'signed-qr-token',
          createdAt: new Date('2099-09-01T10:00:00.000Z'),
          event: { id: 3, name: 'Makers Market', location: 'Bengaluru' },
          pass: { name: 'VIP', price: 250 },
        })
        .mockResolvedValueOnce({
          id: 12,
          eventId: 3,
          userId: 4,
          attendeeName: 'Ada Lovelace',
          email: 'user@example.com',
          phone: '9876543210',
          amount: 500,
          selectedDate: '2099-09-12',
          status: 'pending',
          quantity: 2,
          qrToken: 'pending-token',
          createdAt: new Date('2099-09-01T10:00:00.000Z'),
          event: { id: 3, name: 'Makers Market', location: 'Bengaluru' },
          pass: { name: 'VIP', price: 250 },
        }),
    };
    const service = new UsersService({} as any, registrationRepository as any);

    await expect(service.getRegisteredEventDetails(4, 11)).resolves.toMatchObject({
      id: 11,
      status: 'confirmed',
      qrToken: 'signed-qr-token',
      event: { id: 3, name: 'Makers Market', location: 'Bengaluru' },
    });

    await expect(service.getRegisteredEventDetails(4, 12)).resolves.toMatchObject({
      id: 12,
      status: 'pending',
      qrToken: undefined,
    });
  });
});
