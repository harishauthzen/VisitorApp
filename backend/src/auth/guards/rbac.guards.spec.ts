import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RolesGuard } from './roles.guard.js';
import { PermissionsGuard } from './permissions.guard.js';
import { AdminJwtStrategy } from '../strategies/jtw-strategies.js';
import { DEFAULT_ORGANIZER_PERMISSIONS } from '../rbac.js';

function createHttpContext(user: any): ExecutionContext {
  return {
    getHandler: () => (() => undefined),
    getClass: () => class DummyController {},
    switchToHttp: () => ({
      getRequest: () => ({ user }),
    }),
  } as unknown as ExecutionContext;
}

describe('RolesGuard', () => {
  it('allows access when no roles metadata is set', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(undefined),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createHttpContext({ id: 1, role: 'user' }))).toBe(true);
  });

  it('allows super_admin when super_admin is required', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['super_admin']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createHttpContext({ id: 1, role: 'super_admin' }))).toBe(true);
  });

  it('blocks organizer from super_admin-only routes', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['super_admin']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(() =>
      guard.canActivate(createHttpContext({ id: 2, role: 'organizer' })),
    ).toThrow(ForbiddenException);
  });

  it('normalizes legacy admin role to super_admin', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['super_admin']),
    } as unknown as Reflector;
    const guard = new RolesGuard(reflector);

    expect(guard.canActivate(createHttpContext({ id: 1, role: 'admin' }))).toBe(true);
  });
});

describe('PermissionsGuard', () => {
  it('always allows super_admin regardless of required permission', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['canPermanentlyDelete']),
    } as unknown as Reflector;
    const guard = new PermissionsGuard(reflector);

    expect(guard.canActivate(createHttpContext({ id: 1, role: 'super_admin' }))).toBe(true);
  });

  it('allows organizer when required boolean permission is enabled', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['canScanQr']),
    } as unknown as Reflector;
    const guard = new PermissionsGuard(reflector);

    expect(
      guard.canActivate(
        createHttpContext({
          id: 2,
          role: 'organizer',
          permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, canScanQr: true },
        }),
      ),
    ).toBe(true);
  });

  it('throws ForbiddenException when organizer lacks required permission', () => {
    const reflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['canPermanentlyDelete']),
    } as unknown as Reflector;
    const guard = new PermissionsGuard(reflector);

    expect(() =>
      guard.canActivate(
        createHttpContext({
          id: 2,
          role: 'organizer',
          permissions: { ...DEFAULT_ORGANIZER_PERMISSIONS, canPermanentlyDelete: false },
        }),
      ),
    ).toThrow(ForbiddenException);
  });

  it('allows gate_staff to scan QR codes but blocks deleting scan history', () => {
    const scanReflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['canScanQr']),
    } as unknown as Reflector;
    const deleteScanReflector = {
      getAllAndOverride: vi.fn().mockReturnValue(['canDeleteScanHistory']),
    } as unknown as Reflector;

    expect(
      new PermissionsGuard(scanReflector).canActivate(
        createHttpContext({ id: 9, role: 'gate_staff', permissions: { canScanQr: true } }),
      ),
    ).toBe(true);

    expect(() =>
      new PermissionsGuard(deleteScanReflector).canActivate(
        createHttpContext({ id: 9, role: 'gate_staff', permissions: { canScanQr: true } }),
      ),
    ).toThrow(ForbiddenException);

    // Organizer also blocked from deleting scan history by default
    expect(() =>
      new PermissionsGuard(deleteScanReflector).canActivate(
        createHttpContext({ id: 2, role: 'organizer', permissions: DEFAULT_ORGANIZER_PERMISSIONS }),
      ),
    ).toThrow(ForbiddenException);
  });
});

describe('AdminJwtStrategy', () => {
  const originalSecret = process.env.ADMIN_JWT_SECRET;

  beforeEach(() => {
    process.env.ADMIN_JWT_SECRET = 'test-admin-secret';
  });

  afterEach(() => {
    if (originalSecret === undefined) {
      delete process.env.ADMIN_JWT_SECRET;
    } else {
      process.env.ADMIN_JWT_SECRET = originalSecret;
    }
  });

  it('rejects non-ADMIN token types', async () => {
    const strategy = new AdminJwtStrategy();
    await expect(
      strategy.validate({ id: 1, email: 'a@b.com', role: 'organizer', type: 'USER' }),
    ).resolves.toBeNull();
  });

  it('rejects suspended accounts using live DB lookup', async () => {
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 5,
        email: 'org@example.com',
        role: 'organizer',
        isActive: false,
        permissions: DEFAULT_ORGANIZER_PERMISSIONS,
      }),
    };
    const strategy = new AdminJwtStrategy(userRepo as any);

    await expect(
      strategy.validate({ id: 5, email: 'org@example.com', role: 'organizer', type: 'ADMIN' }),
    ).resolves.toBeNull();
  });

  it('rejects accounts demoted to regular user on live DB lookup', async () => {
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 5,
        email: 'demoted@example.com',
        role: 'user',
        isActive: true,
        permissions: null,
      }),
    };
    const strategy = new AdminJwtStrategy(userRepo as any);

    await expect(
      strategy.validate({ id: 5, email: 'demoted@example.com', role: 'organizer', type: 'ADMIN' }),
    ).resolves.toBeNull();
  });

  it('returns live normalized permissions for active organizers', async () => {
    const userRepo = {
      findOne: vi.fn().mockResolvedValue({
        id: 5,
        email: 'org@example.com',
        firstName: 'Live',
        lastName: 'Org',
        role: 'organizer',
        isActive: true,
        permissions: { canScanQr: false, canPermanentlyDelete: true, maxActiveEvents: 3 },
      }),
    };
    const strategy = new AdminJwtStrategy(userRepo as any);

    await expect(
      strategy.validate({ id: 5, email: 'org@example.com', role: 'organizer', type: 'ADMIN' }),
    ).resolves.toMatchObject({
      id: 5,
      role: 'organizer',
      isActive: true,
      permissions: {
        canCreateEvents: true,
        canScanQr: false,
        canPermanentlyDelete: true,
        maxActiveEvents: 3,
      },
    });
  });
});
