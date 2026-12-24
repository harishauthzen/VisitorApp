import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ALL_USER_ROLES, type UserRole } from '../../auth/rbac.js';
import { UpdateOrganizerPermissionsDto } from './update-organizer-permissions.dto.js';

export class UpdateUserRoleDto {
  @IsIn(ALL_USER_ROLES)
  role: UserRole;

  @IsOptional()
  @ValidateNested()
  @Type(() => UpdateOrganizerPermissionsDto)
  permissions?: UpdateOrganizerPermissionsDto;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;

  @IsOptional()
  @IsBoolean()
  restorePreviousPermissions?: boolean;

  @IsOptional()
  @IsBoolean()
  restorePreviousGateStaff?: boolean;
}
