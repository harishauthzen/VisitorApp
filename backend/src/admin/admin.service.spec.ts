import { BadRequestException, ConflictException, UnauthorizedException } from '@nestjs/common';
import bcrypt from 'bcrypt';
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
  quotaRequests?: any[];
  registrationsCount?: number;
  revenueRaw?: string;
} = {}) {
  const users = overrides.users ?? [];
  const events = overrides.events ?? [];
  const quotaRequests = overrides.quotaRequests ?? [];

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
    save: vi.fn().mockImplementation(async (value) => value),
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

  const auditLogRepo = {
    create: vi.fn((data) => ({ id: 1, createdAt: new Date(), ...data })),
    save: vi.fn().mockImplementation(async (v) => v),
    count: vi.fn().mockResolvedValue(0),
    findOne: vi.fn().mockResolvedValue({ id: 7, action: 'platform_settings_updated' }),
    delete: vi.fn().mockResolvedValue({ affected: 1 }),
  };

  let settingsState: any = {
    id: 1,
    bookingHoldMinutes: 10,
    maxTicketsPerBooking: 10,
    bookingsPaused: false,
    maintenanceNotice: null,
    defaultOrganizerPermissions: { ...DEFAULT_ORGANIZER_PERMISSIONS },
    updatedByAdminId: null,
    updatedAt: new Date(),
  };

  const platformSettingsRepo = {
    findOne: vi.fn().mockImplementation(async () => settingsState),
    create: vi.fn((data) => ({ ...data })),
    save: vi.fn().mockImplementation(async (val) => {
      settingsState = { ...val, updatedAt: new Date() };
      return settingsState;
    }),
  };

  const quotaRequestRepo = {
    find: vi.fn().mockImplementation(async ({ where } = {} as any) => {
      return quotaRequests.filter((item) => {
        if (where?.organizerId != null && item.organizerId !== where.organizerId) return false;
        if (where?.status != null && item.status !== where.status) return false;
        return true;
      });
    }),
    findOne: vi.fn().mockImplementation(async ({ where } = {} as any) => {
      return (
        quotaRequests.find((item) => {
          if (where?.id != null && item.id !== where.id) return false;
          if (where?.publicId != null && item.publicId !== where.publicId) return false;
          if (where?.organizerId != null && item.organizerId !== where.organizerId) return false;
          if (where?.status != null && item.status !== where.status) return false;
          return true;
        }) ?? null
      );
    }),
    create: vi.fn((data) => ({
      id: quotaRequests.length + 1,
      publicId: `QTR-TEST0${quotaRequests.length + 1}`,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...data,
    })),
    save: vi.fn().mockImplementation(async (val) => {
      const idx = quotaRequests.findIndex((item) => item.id === val.id);
      if (idx >= 0) quotaRequests[idx] = val;
      else quotaRequests.push(val);
      return val;
    }),
    remove: vi.fn().mockImplementation(async (val) => {
      const idx = quotaRequests.findIndex((item) => item.id === val.id);
      if (idx >= 0) quotaRequests.splice(idx, 1);
      return val;
    }),
  };

  const service = new AdminService(
    userRepo as any,
    eventRepo as any,
    passRepo as any,
    registrationRepo as any,
    scanHistoryRepo as any,
    auditLogRepo as any,
    platformSettingsRepo as any,
    undefined,
    quotaRequestRepo as any,
  );

  return { service, userRepo, eventRepo, auditLogRepo, platformSettingsRepo, quotaRequestRepo };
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
        total: 3,
      },
    });
  });

  it('blocks promoting visitors to orphaned gate_staff via users directory', async () => {
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
        { id: 4, firstName: 'Maya', lastName: 'Rao', email: 'maya@example.com', role: 'user', isActive: true },
      ],
    });

    await expect(
      service.updateUserRole(4, { role: 'gate_staff' }, 1),
    ).rejects.toThrow(BadRequestException);
  });

  it('blocks promoting another account to super_admin (single super admin policy) and requires password to demote legacy extra super_admin', async () => {
    const hashedPassword = await bcrypt.hash('SuperSecret123!', 4);
    const { service, auditLogRepo } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true, password: hashedPassword },
        { id: 2, firstName: 'Peer', lastName: 'Admin', email: 'peer@example.com', role: 'super_admin', isActive: true, password: hashedPassword },
        { id: 4, firstName: 'Maya', lastName: 'Rao', email: 'maya@example.com', role: 'organizer', isActive: true },
      ],
    });

    // Promoting an organizer to super_admin is always blocked (single super admin policy)
    await expect(
      service.updateUserRole(4, { role: 'super_admin', password: 'SuperSecret123!' }, 1),
    ).rejects.toThrow('Only one Super Admin account is allowed on this platform.');

    // Wrong password on removing another super_admin
    await expect(
      service.updateUserRole(2, { role: 'organizer', password: 'WrongPassword' }, 1),
    ).rejects.toThrow(UnauthorizedException);

    // Valid password removes extra super_admin and demotes to organizer
    const demoted = await service.updateUserRole(
      2,
      { role: 'organizer', password: 'SuperSecret123!' },
      1,
    );
    expect(demoted.role).toBe('organizer');
    expect(auditLogRepo.save).toHaveBeenCalled();
  });

  it('updates organizer profile, resets user password, and updates platform settings with password verification on pause toggle', async () => {
    const hashedPassword = await bcrypt.hash('SuperSecret123!', 4);
    const { service } = makeAdminServiceFixture({
      users: [
        { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true, password: hashedPassword },
        { id: 2, firstName: 'Org', lastName: 'One', email: 'org@example.com', phone: '9876543210', role: 'organizer', isActive: true, company: 'OldCo', city: 'Pune' },
      ],
    });

    const edited = await service.updateOrganizerProfile(
      2,
      { company: 'NewCo Events', city: 'Mumbai' },
      { id: 1, email: 'root@example.com', role: 'super_admin' },
    );
    expect(edited.company).toBe('NewCo Events');
    expect(edited.city).toBe('Mumbai');

    await expect(
      service.resetUserPassword(
        2,
        { newPassword: 'TempPassword123', adminPassword: 'Wrong' },
        { id: 1, email: 'root@example.com', role: 'super_admin' },
      ),
    ).rejects.toThrow(UnauthorizedException);

    const resetRes = await service.resetUserPassword(
      2,
      { newPassword: 'TempPassword123', adminPassword: 'SuperSecret123!' },
      { id: 1, email: 'root@example.com', role: 'super_admin' },
    );
    expect(resetRes.reset).toBe(true);

    // Toggling bookingsPaused requires super admin password
    await expect(
      service.updatePlatformSettings(
        { bookingsPaused: true, maintenanceNotice: 'Scheduled upgrade' },
        { id: 1, email: 'root@example.com', role: 'super_admin' },
      ),
    ).rejects.toThrow(BadRequestException);

    const updatedSettings = await service.updatePlatformSettings(
      {
        bookingsPaused: true,
        maintenanceNotice: 'Scheduled upgrade',
        bookingHoldMinutes: 12,
        maxTicketsPerBooking: 6,
        adminPassword: 'SuperSecret123!',
      },
      { id: 1, email: 'root@example.com', role: 'super_admin' },
    );
    expect(updatedSettings.bookingsPaused).toBe(true);
    expect(updatedSettings.bookingHoldMinutes).toBe(12);
    expect(updatedSettings.maxTicketsPerBooking).toBe(6);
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

  it('cascades suspend, selective reactivate, and demote from an organizer to their managed gate staff', async () => {
    const users: any[] = [
      { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
      { id: 10, firstName: 'Priya', lastName: 'Org', email: 'priya@example.com', role: 'organizer', isActive: true },
      { id: 11, firstName: 'Gate', lastName: 'Active', email: 'gate-a@example.com', role: 'gate_staff', isActive: true, managedByAdminId: 10, permissions: { canScanQr: true } },
      { id: 12, firstName: 'Gate', lastName: 'ManualOff', email: 'gate-b@example.com', role: 'gate_staff', isActive: false, managedByAdminId: 10, permissions: { canScanQr: true } },
      { id: 13, firstName: 'Other', lastName: 'Staff', email: 'other@example.com', role: 'gate_staff', isActive: true, managedByAdminId: 99, permissions: { canScanQr: true } },
    ];
    const { service } = makeAdminServiceFixture({ users });

    // 1. Suspending organizer cascades only to active staff under organizer #10
    const suspended = await service.updateUserStatus(10, false, 1);
    expect(suspended.cascadedGateStaffCount).toBe(1);
    expect(users[2].isActive).toBe(false);
    expect(users[2].permissions?.suspendedWithOrganizer).toBe(true);
    expect(users[3].isActive).toBe(false);
    expect(users[3].permissions?.suspendedWithOrganizer).toBeUndefined();
    expect(users[4].isActive).toBe(true); // unrelated organizer's staff untouched

    // 2. Reactivating a gate staff while their organizer is suspended is blocked
    await expect(service.updateUserStatus(11, true, 1)).rejects.toThrow(
      'Cannot reactivate this gate staff account while their managing organizer is suspended',
    );

    // 3. Reactivating organizer with reactivateGateStaff=true restores only cascaded staff
    const reactivated = await service.updateUserStatus(10, true, 1, undefined, undefined, true);
    expect(reactivated.cascadedGateStaffCount).toBe(1);
    expect(users[2].isActive).toBe(true);
    expect(users[2].permissions?.suspendedWithOrganizer).toBeUndefined();
    expect(users[3].isActive).toBe(false); // manually suspended staff stays suspended

    // 4. Demoting organizer to regular user demotes ALL of their managed gate staff to user
    const demoted = await service.updateUserRole(10, { role: 'user' }, 1);
    expect(demoted.role).toBe('user');
    expect(demoted.cascadedGateStaffCount).toBe(2);
    expect(users[2].role).toBe('user');
    expect(users[2].managedByAdminId).toBeNull();
    expect(users[2].permissions).toBeNull();
    expect(users[3].role).toBe('user');
    expect(users[3].managedByAdminId).toBeNull();
    expect(users[4].role).toBe('gate_staff'); // other organizer's staff untouched
  });

  it('blocks super_admin from promoting gate_staff to organizer and allows managing organizer to transfer organizership with password verification', async () => {
    const orgPasswordHash = await bcrypt.hash('OrgSecret123!', 4);
    const users: any[] = [
      { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
      {
        id: 10,
        firstName: 'Priya',
        lastName: 'Org',
        email: 'priya@example.com',
        role: 'organizer',
        isActive: true,
        password: orgPasswordHash,
        managedByAdminId: 1,
        permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, maxActiveEvents: 7 },
      },
      { id: 11, firstName: 'Rohan', lastName: 'Staff', email: 'rohan@example.com', role: 'gate_staff', isActive: true, managedByAdminId: 10, permissions: { canScanQr: true } },
      { id: 12, firstName: 'Meera', lastName: 'Helper', email: 'meera@example.com', role: 'gate_staff', isActive: true, managedByAdminId: 10, permissions: { canScanQr: true } },
    ];
    const events: any[] = [
      { id: 100, name: 'Summer Gala', organizerId: 10 },
      { id: 101, name: 'Winter Expo', organizerId: 10 },
    ];
    const { service, auditLogRepo } = makeAdminServiceFixture({ users, events });

    // 1. Super Admin cannot change an organizer's gate_staff role (neither promote nor demote)
    await expect(
      service.updateUserRole(11, { role: 'organizer' }, 1),
    ).rejects.toThrow('Gate Staff role changes are managed exclusively by their Event Organizer');
    await expect(
      service.updateUserRole(11, { role: 'user' }, 1),
    ).rejects.toThrow('Gate Staff role changes are managed exclusively by their Event Organizer');

    // 2. Wrong password rejects ownership transfer
    await expect(
      service.transferOrganizership(
        11,
        { password: 'WrongPassword' },
        { id: 10, email: 'priya@example.com', role: 'organizer' },
      ),
    ).rejects.toThrow('Incorrect account password');

    // 3. Valid password transfers organizership, all events, and remaining gate staff
    const result = await service.transferOrganizership(
      11,
      { password: 'OrgSecret123!', keepSelfAsGateStaff: false },
      { id: 10, email: 'priya@example.com', role: 'organizer' },
    );

    expect(result).toMatchObject({
      transferred: true,
      newOrganizerId: 11,
      previousOwnerNextRole: 'user',
      transferredEventCount: 2,
      transferredStaffCount: 1,
    });
    expect(users[2].role).toBe('organizer');
    expect(users[2].permissions?.maxActiveEvents).toBe(7);
    expect(users[1].role).toBe('user');
    expect(users[1].permissions).toBeNull();
    expect(users[3].managedByAdminId).toBe(11);
    expect(events[0].organizerId).toBe(11);
    expect(events[1].organizerId).toBe(11);
    expect(auditLogRepo.save).toHaveBeenCalled();

    // 4. New organizer (#11) can transfer organizership BACK to previous organizer (#10) even though #10 became a Visitor!
    users[2].password = orgPasswordHash;
    const formerBeforeReturn = await service.listFormerGateTeam({
      id: 11,
      email: 'rohan@example.com',
      role: 'organizer',
    });
    expect(formerBeforeReturn.previousOrganizer?.id).toBe(10);

    const returned = await service.transferOrganizership(
      10,
      { password: 'OrgSecret123!', keepSelfAsGateStaff: true },
      { id: 11, email: 'rohan@example.com', role: 'organizer' },
    );
    expect(returned).toMatchObject({
      transferred: true,
      newOrganizerId: 10,
      previousOwnerNextRole: 'gate_staff',
      transferredEventCount: 2,
    });
    expect(users[1].role).toBe('organizer');
    expect(users[2].role).toBe('gate_staff');
    expect(users[2].managedByAdminId).toBe(10);
  });

  it('supports organizer demoting/restoring gate staff, resetting staff password, and super admin restoring a demoted organizer with previous permissions & staff', async () => {
    const orgPasswordHash = await bcrypt.hash('OrgSecret123!', 4);
    const users: any[] = [
      { id: 1, firstName: 'Root', lastName: 'Admin', email: 'root@example.com', role: 'super_admin', isActive: true },
      {
        id: 20,
        firstName: 'Ananya',
        lastName: 'Org',
        email: 'ananya@example.com',
        role: 'organizer',
        isActive: true,
        password: orgPasswordHash,
        permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, canPermanentlyDelete: true, maxActiveEvents: 9 },
      },
      {
        id: 21,
        firstName: 'Kabir',
        lastName: 'Gate',
        email: 'kabir@example.com',
        role: 'gate_staff',
        isActive: true,
        managedByAdminId: 20,
        permissions: { canScanQr: true, canViewScanHistory: false, assignedEventIds: [50] },
      },
    ];
    const events: any[] = [{ id: 50, name: 'Tech Conf', organizerId: 20 }];
    const { service } = makeAdminServiceFixture({ users, events });
    const orgActor = { id: 20, email: 'ananya@example.com', role: 'organizer' as const };

    // Organizer resets gate staff password
    await expect(
      service.resetGateStaffPassword(
        21,
        { newPassword: 'StaffTemp123!', organizerPassword: 'Wrong' },
        orgActor,
      ),
    ).rejects.toThrow('Incorrect organizer password');
    const pwRes = await service.resetGateStaffPassword(
      21,
      { newPassword: 'StaffTemp123!', organizerPassword: 'OrgSecret123!' },
      orgActor,
    );
    expect(pwRes.reset).toBe(true);
    expect(await bcrypt.compare('StaffTemp123!', users[2].password)).toBe(true);

    // Organizer demotes gate staff to Visitor and promotes them back to Gate Staff
    await service.demoteGateStaff(21, orgActor);
    expect(users[2].role).toBe('user');
    expect(users[2].roleHistory?.previousRole).toBe('gate_staff');

    const former = await service.listFormerGateTeam(orgActor);
    expect(former.formerGateStaff).toHaveLength(1);
    expect(former.formerGateStaff[0].id).toBe(21);

    await service.restoreGateStaff(21, orgActor);
    expect(users[2].role).toBe('gate_staff');
    expect(users[2].managedByAdminId).toBe(20);
    expect(users[2].permissions?.canViewScanHistory).toBe(false);
    expect(users[2].permissions?.assignedEventIds).toEqual([50]);

    // Super Admin demotes Organizer -> cascades Gate Staff, then restores Organizer with previous permissions & staff
    const demotedOrg = await service.updateUserRole(20, { role: 'user' }, 1);
    expect(demotedOrg.cascadedGateStaffCount).toBe(1);
    expect(users[1].role).toBe('user');
    expect(users[1].roleHistory?.previousRole).toBe('organizer');
    expect(users[2].role).toBe('user');
    expect(users[2].roleHistory?.demotedWithOrganizerId).toBe(20);

    const restoredOrg = await service.updateUserRole(
      20,
      { role: 'organizer', restorePreviousPermissions: true, restorePreviousGateStaff: true },
      1,
    );
    expect(restoredOrg.restoredPreviousPermissions).toBe(true);
    expect(restoredOrg.restoredGateStaffCount).toBe(1);
    expect(users[1].permissions?.canPermanentlyDelete).toBe(true);
    expect(users[1].permissions?.maxActiveEvents).toBe(9);
    expect(users[2].role).toBe('gate_staff');
    expect(users[2].managedByAdminId).toBe(20);
  });

  it('supports organizer quota increase requests and unified Super Admin approvals review', async () => {
    const users: any[] = [
      { id: 1, firstName: 'Root', lastName: 'Admin', email: 'super@example.com', role: 'super_admin', isActive: true },
      {
        id: 30,
        publicId: 'USR-ORG030',
        firstName: 'Meera',
        lastName: 'Nair',
        email: 'meera@example.com',
        role: 'organizer',
        isActive: true,
        permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, canPublishEvents: false, maxActiveEvents: 2 },
      },
      {
        id: 31,
        publicId: 'USR-ORG031',
        firstName: 'Dev',
        lastName: 'Patel',
        email: 'dev@example.com',
        role: 'organizer',
        isActive: true,
        permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, canPublishEvents: true, maxActiveEvents: 5 },
      },
    ];
    const events: any[] = [
      {
        id: 101,
        publicId: 'EVT-DRF101',
        name: 'Winter Design Expo',
        location: 'Bengaluru',
        startDate: new Date('2099-11-10T09:00:00.000Z'),
        endDate: new Date('2099-11-12T18:00:00.000Z'),
        isPublished: false,
        organizerId: 30,
        organizer: users[1],
        passes: [{ id: 1, isActive: true }],
        createdAt: new Date(),
      },
      {
        id: 102,
        publicId: 'EVT-DRF102',
        name: 'Private Self-Publish Draft',
        location: 'Mumbai',
        startDate: new Date('2099-12-01T09:00:00.000Z'),
        endDate: new Date('2099-12-02T18:00:00.000Z'),
        isPublished: false,
        organizerId: 31,
        organizer: users[2],
        passes: [{ id: 2, isActive: true }],
        createdAt: new Date(),
      },
    ];

    const { service, auditLogRepo } = makeAdminServiceFixture({ users, events });
    const orgActor = { id: 30, email: 'meera@example.com', role: 'organizer' as const };
    const superActor = { id: 1, email: 'super@example.com', role: 'super_admin' as const };

    // Rejects limit <= currentLimit
    await expect(
      service.createQuotaRequest({ requestedLimit: 2, reason: 'Need more events' }, orgActor),
    ).rejects.toThrow(BadRequestException);

    // Creates pending quota request
    const created = await service.createQuotaRequest(
      { requestedLimit: 5, reason: 'Running 5 holiday workshops across cities' },
      orgActor,
    );
    expect(created).toMatchObject({
      organizerId: 30,
      currentLimit: 2,
      requestedLimit: 5,
      status: 'pending',
    });

    // Rejects duplicate pending request
    await expect(
      service.createQuotaRequest({ requestedLimit: 6, reason: 'Another request' }, orgActor),
    ).rejects.toThrow(ConflictException);

    // Unified approvals queue returns ONLY drafts from organizers without canPublishEvents + quota requests
    const approvals = await service.getApprovals();
    expect(approvals.summary).toEqual({
      pendingDraftsCount: 1,
      pendingQuotaRequestsCount: 1,
      totalPendingApprovals: 2,
      reviewedQuotaRequestsCount: 0,
    });
    expect(approvals.draftEvents).toHaveLength(1);
    expect(approvals.draftEvents[0].id).toBe(101);
    expect(approvals.quotaRequests).toHaveLength(1);

    // Super Admin approves with adjusted limit = 4
    const reviewed = await service.reviewQuotaRequest(
      String(created.id),
      { decision: 'approved', approvedLimit: 4, reviewNote: 'Approved for Q4 schedule' },
      superActor,
    );
    expect(reviewed).toMatchObject({
      status: 'approved',
      approvedLimit: 4,
      reviewNote: 'Approved for Q4 schedule',
    });
    expect(users[1].permissions.maxActiveEvents).toBe(4);
    expect(auditLogRepo.save).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'organizer_quota_approved' }),
    );

    // Organizer can create a new request and cancel it while pending
    const secondReq = await service.createQuotaRequest(
      { requestedLimit: 8, reason: 'Expanding next quarter' },
      orgActor,
    );
    await expect(service.cancelMyQuotaRequest(String(secondReq.id), orgActor)).resolves.toEqual({
      cancelled: true,
    });
    expect(await service.listMyQuotaRequests(orgActor)).toHaveLength(1);
  });

  it('logs accurate onboarding defaults changes in audit logs and supports deleting and purging audit logs', async () => {
    const adminPasswordHash = await bcrypt.hash('SuperSecret123!', 10);
    const users: any[] = [
      {
        id: 1,
        firstName: 'Root',
        lastName: 'Admin',
        email: 'super@example.com',
        password: adminPasswordHash,
        role: 'super_admin',
        isActive: true,
      },
    ];
    const { service, auditLogRepo } = makeAdminServiceFixture({ users });
    const superActor = { id: 1, email: 'super@example.com', role: 'super_admin' as const };

    // 1. Saving onboarding defaults logs onboarding-specific details (not booking hold)
    await service.updatePlatformSettings(
      {
        defaultOrganizerPermissions: {
          ...DEFAULT_ORGANIZER_PERMISSIONS,
          canPublishEvents: false,
          maxActiveEvents: 5,
        },
      },
      superActor,
    );
    expect(auditLogRepo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'platform_settings_updated',
        targetLabel: 'Onboarding Defaults',
        summary: expect.stringContaining('Updated organizer onboarding defaults'),
      }),
    );
    const onboardingCall = auditLogRepo.save.mock.calls.at(-1)?.[0];
    expect(onboardingCall.summary).toContain('disabled: Publish events');
    expect(onboardingCall.summary).toContain('Unlimited → 5');
    expect(onboardingCall.summary).not.toContain('hold 10m');

    // 2. Resetting onboarding defaults logs reset summary
    await service.updatePlatformSettings(
      {
        defaultOrganizerPermissions: { ...DEFAULT_ORGANIZER_PERMISSIONS },
        resetOnboardingDefaults: true,
      },
      superActor,
    );
    expect(auditLogRepo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetLabel: 'Onboarding Defaults',
        summary: expect.stringContaining('Reset organizer onboarding defaults to recommended'),
      }),
    );

    // 3. Delete single and bulk audit log entries
    await expect(service.deleteAuditLog(7)).resolves.toEqual({ deleted: true, id: 7 });
    auditLogRepo.delete.mockResolvedValueOnce({ affected: 3 });
    await expect(service.bulkDeleteAuditLogs({ ids: [1, 2, 3] })).resolves.toEqual({
      deletedCount: 3,
    });

    // 4. Purge verifies Super Admin password and records audit_logs_purged
    await expect(
      service.purgeAuditLogs({ olderThanDays: 30, adminPassword: 'WrongPassword' }, superActor),
    ).rejects.toThrow('Incorrect Super Admin password');

    auditLogRepo.delete.mockResolvedValueOnce({ affected: 12 });
    const purgeResult = await service.purgeAuditLogs(
      { olderThanDays: 30, adminPassword: 'SuperSecret123!' },
      superActor,
    );
    expect(purgeResult).toEqual({ deletedCount: 12 });
    expect(auditLogRepo.save).toHaveBeenLastCalledWith(
      expect.objectContaining({
        action: 'audit_logs_purged',
        summary: expect.stringContaining('Pruned 12 audit log entries older than 30 days'),
      }),
    );
  });
});
