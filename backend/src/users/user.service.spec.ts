import { BadRequestException } from '@nestjs/common';
import bcrypt from 'bcrypt';
import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './user.service.js';

describe('UsersService', () => {
  it('updates profile details without returning the password hash', async () => {
    const user = {
      id: 4,
      publicId: 'USR-4K8M2P',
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
      publicId: 'USR-4K8M2P',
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

  it('allows saving profile details with an empty or omitted optional company name', async () => {
    const user = {
      id: 4,
      publicId: 'USR-4K8M2P',
      email: 'user@example.com',
      phone: '+1234567890',
      password: 'stored-hash',
      firstName: 'Ada',
      lastName: 'Lovelace',
      gender: 'Female',
      city: 'London',
      company: 'Old Co',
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
      company: '   ',
    });

    expect(result.company).toBeNull();
  });

  it('verifies current password before changing password and rejects mismatches or reuse', async () => {
    const oldHash = await bcrypt.hash('OldPassword123', 4);
    const user = {
      id: 7,
      email: 'ada@example.com',
      password: oldHash,
    };
    const userRepository = {
      findOne: vi.fn().mockResolvedValue(user),
      save: vi.fn().mockImplementation(async (value) => value),
    };
    const service = new UsersService(userRepository as any, {} as any);

    await expect(
      service.changePassword(7, {
        currentPassword: 'WrongPassword',
        newPassword: 'NewPassword123',
        confirmPassword: 'NewPassword123',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.changePassword(7, {
        currentPassword: 'OldPassword123',
        newPassword: 'NewPassword123',
        confirmPassword: 'DifferentPassword123',
      }),
    ).rejects.toThrow('New password and confirm password do not match');

    await expect(
      service.changePassword(7, {
        currentPassword: 'OldPassword123',
        newPassword: 'OldPassword123',
        confirmPassword: 'OldPassword123',
      }),
    ).rejects.toThrow('New password must be different from your current password');

    const updated = await service.changePassword(7, {
      currentPassword: 'OldPassword123',
      newPassword: 'NewPassword123',
      confirmPassword: 'NewPassword123',
    });
    expect(updated.success).toBe(true);
    expect(await bcrypt.compare('NewPassword123', user.password)).toBe(true);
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

  it('resolves visitor registration details by REG publicId', async () => {
    const registrationRepository = {
      findOne: vi.fn().mockImplementation(async ({ where }: any) => {
        if (where?.publicId === 'REG-8W3Q5K') {
          return {
            id: 15,
            publicId: 'REG-8W3Q5K',
            eventId: 3,
            passId: 7,
            userId: 4,
            attendeeName: 'Ada Lovelace',
            email: 'user@example.com',
            phone: '9876543210',
            amount: 500,
            selectedDate: '2099-09-12',
            status: 'confirmed',
            quantity: 1,
            qrToken: 'signed-qr-token',
            createdAt: new Date('2099-09-01T10:00:00.000Z'),
            event: { id: 3, publicId: 'EVT-9T2N6B', name: 'Makers Market', location: 'Bengaluru' },
            pass: { id: 7, publicId: 'PAS-6H3P9M', name: 'VIP', price: 500 },
          };
        }
        return null;
      }),
    };
    const service = new UsersService({} as any, registrationRepository as any);

    await expect(service.getRegisteredEventDetails(4, 'reg-8w3q5k')).resolves.toMatchObject({
      id: 15,
      publicId: 'REG-8W3Q5K',
      event: { id: 3, publicId: 'EVT-9T2N6B', name: 'Makers Market' },
      pass: { id: 7, publicId: 'PAS-6H3P9M', name: 'VIP' },
    });
  });
});
