import { Test, TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import { AdminController } from './admin.controller.js';
import { AdminService } from './admin.service.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth-guards.js';
import { AdminAuthGuard } from '../auth/guards/admin-guards.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { ROLES_KEY } from '../auth/decorators/roles.decorator.js';

describe('AdminController', () => {
  let controller: AdminController;
  const adminServiceMock = {
    getPlatformOverview: vi.fn(),
    getPlatformSettings: vi.fn(),
    updatePlatformSettings: vi.fn(),
    listAuditLogs: vi.fn(),
    listOrganizers: vi.fn(),
    createOrganizer: vi.fn(),
    updateOrganizerProfile: vi.fn(),
    updateOrganizerPermissions: vi.fn(),
    listUsers: vi.fn(),
    updateUserRole: vi.fn(),
    updateUserStatus: vi.fn(),
    resetUserPassword: vi.fn(),
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      controllers: [AdminController],
      providers: [
        {
          provide: AdminService,
          useValue: adminServiceMock,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: vi.fn(() => true) })
      .overrideGuard(AdminAuthGuard)
      .useValue({ canActivate: vi.fn(() => true) })
      .overrideGuard(RolesGuard)
      .useValue({ canActivate: vi.fn(() => true) })
      .compile();

    controller = module.get<AdminController>(AdminController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('should require AdminAuthGuard and RolesGuard and restrict management endpoints to super_admin', () => {
    const guards = Reflect.getMetadata('__guards__', AdminController) ?? [];

    expect(guards).toContain(AdminAuthGuard);
    expect(guards).toContain(RolesGuard);
    expect(guards).not.toContain(JwtAuthGuard);

    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.getDashboard),
    ).toEqual(['gate_staff', 'organizer', 'super_admin']);

    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.listGateStaff),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.createGateStaff),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.listFormerGateTeam),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.updateGateStaff),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.demoteGateStaff),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.restoreGateStaff),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.resetGateStaffPassword),
    ).toEqual(['organizer']);
    expect(
      Reflect.getMetadata(ROLES_KEY, AdminController.prototype.transferOrganizership),
    ).toEqual(['organizer']);

    const superAdminOnlyMethods = [
      'getPlatformOverview',
      'getPlatformSettings',
      'updatePlatformSettings',
      'listAuditLogs',
      'listOrganizers',
      'createOrganizer',
      'updateOrganizerProfile',
      'updateOrganizerPermissions',
      'listUsers',
      'updateUserRole',
      'updateUserStatus',
      'resetUserPassword',
    ] as const;

    for (const method of superAdminOnlyMethods) {
      expect(
        Reflect.getMetadata(ROLES_KEY, AdminController.prototype[method]),
      ).toEqual(['super_admin']);
    }
  });
});
