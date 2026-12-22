import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/roles.decorator.js';
import {
  getEffectivePermissions,
  normalizeUserRole,
  PERMISSION_LABELS,
  type BooleanPermissionKey,
} from '../rbac.js';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<
      BooleanPermissionKey[]
    >(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    const role = normalizeUserRole(user?.role);

    if (role === 'super_admin') {
      return true;
    }

    if (role !== 'organizer' && role !== 'gate_staff') {
      throw new ForbiddenException(
        'You do not have permission to perform this action',
      );
    }

    const permissions = getEffectivePermissions(role, user?.permissions);
    const missing = requiredPermissions.find((key) => !permissions?.[key]);

    if (missing) {
      throw new ForbiddenException(
        `Your ${role === 'gate_staff' ? 'gate staff' : 'organizer'} account is not permitted to ${PERMISSION_LABELS[missing]}. Contact the platform administrator.`,
      );
    }

    return true;
  }
}
