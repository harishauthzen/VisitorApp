import { SetMetadata } from '@nestjs/common';
import type { BooleanPermissionKey, UserRole } from '../rbac.js';

export const ROLES_KEY = 'rbac:roles';
export const PERMISSIONS_KEY = 'rbac:permissions';

export const Roles = (...roles: UserRole[]) => SetMetadata(ROLES_KEY, roles);

export const RequirePermission = (...permissions: BooleanPermissionKey[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
