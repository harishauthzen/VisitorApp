import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AdminService } from './admin.service.js';
import { DEFAULT_ORGANIZER_PERMISSIONS } from '../auth/rbac.js';

function unwrapFindValue(val: any): string {
  if (val && typeof val === 'object' && 'value' in val) {
    return String(val.value);
  }
  return String(val ?? '');
}

function makeAdminServiceFixture(overrides: {
  users?: any[];
  events?: any[];
  registrationsCount?: number;
  revenueRaw?: string;
} = {}) {
  const users = overrides.users ?? [];
  const events = overrides.events ?? [];

  const userRepo = {
    find: vi.fn().mockResolvedValue(users),
    findOne: vi.fn().mockImplementation(async ({ where }) => {
      if (where?.id != null) {
        return users.find((u) => u.id === where.id) ?? null;
      }
      if (where?.email != null) {
        const needle = unwrapFindValue(where.email).toLowerCase();
        return users.find((u) => String(u.email).toLowerCase() === needle) ?? null;
      }
      if (where?.phone != null) {
        const needle = unwrapFindValue(where.phone);
        return users.find((u) => String(u.phone) === needle) ?? null;
      }
      return null;
    }),
    create: vi.fn((data) => ({ id: 99, createdAt: new Date(), ...data })),
    save: vi.fn().mockImplementation(async (value) => value),
  };

  const eventRepo = {
    find: vi.fn().mockResolvedValue(events),
    count: vi.fn().mockImplementation(async ({ withDeleted } = {} as any) =>
      withDeleted ? 1 : events.length,
    ),
  };

  const passRepo = {
    count: vi.fn().mockImplementation(async ({ withDeleted } = {} as any) =>
      withDeleted ? 2 : 4,
    ),
  };

  const registrationRepo = {
    count: vi.fn().mockImplementation(async ({ withDeleted } = {} as any) =>
      withDeleted ? 0 : (overrides.registrationsCount ?? 10),
    ),
    createQueryBuilder: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      getRawOne: vi.fn().mockResolvedValue({ totalRevenue: overrides.revenueRaw ?? '5000' }),
    }),
  };

  const scanHistoryRepo = {
    count: vi.fn().mockImplementation(async ({ withDeleted } = {} as any) =>
      withDeleted ? 1 : 3,
    ),
  };

  const service = new AdminService(
    userRepo as any,
    eventRepo as any,
    passRepo as any,
    registrationRepo as any,
    scanHistoryRepo as any,
  );

  return { service, userRepo, eventRepo };
}

describe('AdminService', () => {
  const superAdminId = 1;

  it('creates an organizer account with hashed password and normalized permissions', async () => {
    const { service, userRepo } = makeAdminServiceFixture();

    const created = await service.createOrganizer(
      {
        firstName: 'Asha',
        lastName: 'Patel',
        email: 'Asha@Example.com',
        phone: '+919876543210',
        password: 'password123',
        permissions: { canUseDynamicPricing: false, maxActiveEvents: 5 },
      },
      superAdminId,
    );

    expect(userRepo.save).toHaveBeenCalled();
    expect(created).toMatchObject({
      email: 'asha@example.com',
      role: 'organizer',
      isActive: true,
      managedByAdminId: 1,
      permissions: {
        ...DEFAULT_ORGANIZER_PERMISSIONS,
        canUseDynamicPricing: false,
        maxActiveEvents: 5,
      },
    });
  });

  it('throws ConflictException when creating an organizer with duplicate email or phone', async () => {
    const { service } = makeAdminServiceFixture({
      users: [{ id: 2, email: 'taken@example.com', phone: '9876543210', role: 'user', isActive: true }],
    });

    await expect(
      service.createOrganizer(
        {
          firstName: 'Dup',
          lastName: 'User',
          email: 'taken@example.com',
          phone: '9999999999',
          password: 'password123',
        },
        superAdminId,
      ),
    ).rejects.toThrow(ConflictException);
  });

  it('updates organizer permissions and rejects non-organizer accounts', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 2, firstName: 'Org', lastName: 'One', email: 'org@example.com', role: 'organizer', isActive: true, permissions: null },
        { id: 3, firstName: 'Vis', lastName: 'Two', email: 'vis@example.com', role: 'user', isActive: true, permissions: null },
      ],
    });

    const updated = await service.updateOrganizerPermissions(2, {
      canPublishEvents: false,
      canPermanentlyDelete: true,
      maxActiveEvents: 2,
    });

    expect(updated.permissions).toMatchObject({
      canPublishEvents: false,
      canPermanentlyDelete: true,
      maxActiveEvents: 2,
    });

    await expect(
      service.updateOrganizerPermissions(3, { canPublishEvents: false }),
    ).rejects.toThrow(BadRequestException);
  });

  it('prevents self-demotion and demoting the last active super_admin', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
        { id: 2, firstName: 'Second', lastName: 'Admin', email: 'root2@example.com', role: 'super_admin', isActive: true },
      ],
    });

    // Self-demotion blocked even when another super admin exists
    await expect(
      service.updateUserRole(1, { role: 'organizer' }, 1),
    ).rejects.toThrow(BadRequestException);

    // Last active super admin protection
    const singleAdminFixture = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
      ],
    });
    await expect(
      singleAdminFixture.service.updateUserRole(1, { role: 'organizer' }, 999),
    ).rejects.toThrow('Cannot demote the last active super admin account');
  });

  it('promotes a regular user to organizer with default permissions', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
        { id: 4, firstName: 'Maya', lastName: 'Rao', email: 'maya@example.com', role: 'user', isActive: true, permissions: null },
      ],
    });

    const promoted = await service.updateUserRole(4, { role: 'organizer' }, superAdminId);
    expect(promoted).toMatchObject({
      id: 4,
      role: 'organizer',
      managedByAdminId: 1,
      permissions: DEFAULT_ORGANIZER_PERMISSIONS,
    });
  });

  it('blocks self-suspension and suspending the last active super_admin', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
        { id: 2, firstName: 'Second', lastName: 'Admin', email: 'root2@example.com', role: 'super_admin', isActive: true },
      ],
    });

    await expect(service.updateUserStatus(1, false, 1)).rejects.toThrow(BadRequestException);

    const singleAdminFixture = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
      ],
    });
    await expect(
      singleAdminFixture.service.updateUserStatus(1, false, 999),
    ).rejects.toThrow('Cannot suspend the last active super admin account');
  });

  it('computes platform overview counts and confirmed revenue', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, role: 'super_admin', isActive: true },
        { id: 2, role: 'organizer', isActive: true },
        { id: 3, role: 'user', isActive: true },
        { id: 4, role: 'organizer', isActive: false },
      ],
      events: [
        { id: 10, isActive: true, isPublished: true, startDate: '2099-01-01T00:00:00Z', endDate: '2099-01-02T00:00:00Z' },
      ],
      registrationsCount: 15,
      revenueRaw: '12500',
    });

    const overview = await service.getPlatformOverview();
    expect(overview.accounts).toEqual({
      total: 4,
      visitors: 1,
      gateStaff: 0,
      organizers: 2,
      superAdmins: 1,
      suspended: 1,
    });
    expect(overview.events.total).toBe(1);
    expect(overview.database).toMatchObject({
      passes: 4,
      registrations: 15,
      confirmedRevenue: 12500,
      qrScans: 3,
      trash: {
        events: 1,
        passes: 2,
        registrations: 0,
        scans: 1,
        total: 4,
      },
    });
  });

  it('creates scoped gate_staff accounts and prevents organizers from assigning foreign events', async () => {
    const fixture = makeAdminServiceFixture({
      users: [],
      events: [
        { id: 10, name: 'My Event', organizerId: 5 },
        { id: 20, name: 'Other Event', organizerId: 99 },
      ],
    });
    fixture.eventRepo.find = vi.fn().mockImplementation(async ({ where }: any) => {
      const requested: number[] = where?.id?._value ?? [];
      return [
        { id: 10, name: 'My Event', organizerId: 5 },
        { id: 20, name: 'Other Event', organizerId: 99 },
      ].filter((e) => requested.includes(e.id));
    });

    const organizerActor = { id: 5, email: 'org@example.com', role: 'organizer' as const };

    await expect(
      fixture.service.createGateStaff(
        {
          firstName: 'Rohan',
          lastName: 'Gate',
          email: 'gate1@example.com',
          phone: '+919876543210',
          password: 'Password123',
          assignedEventIds: [20],
        },
        organizerActor,
      ),
    ).rejects.toThrow('only assign gate staff to events you organize');

    const created = await fixture.service.createGateStaff(
      {
        firstName: 'Rohan',
        lastName: 'Gate',
        email: 'gate1@example.com',
        phone: '+919876543210',
        password: 'Password123',
        assignedEventIds: [10],
      },
      organizerActor,
    );
    expect(created).toMatchObject({
      role: 'gate_staff',
      managedByAdminId: 5,
      assignedEventIds: [10],
    });
    expect(created.permissions?.canScanQr).toBe(true);
    expect(created.permissions?.canDeleteScanHistory).toBe(false);
  });
});
