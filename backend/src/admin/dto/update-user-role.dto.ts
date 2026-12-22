import { IsIn, IsNotEmpty, IsOptional, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { ALL_USER_ROLES, type UserRole } from '../../auth/rbac.js';
import { OrganizerPermissionsDto } from './create-organizer.dto.js';

export class UpdateUserRoleDto {
  @IsNotEmpty()
  @IsIn(ALL_USER_ROLES)
  role: UserRole;

  @IsOptional()
  @ValidateNested()
  @Type(() => OrganizerPermissionsDto)
  permissions?: OrganizerPermissionsDto;
}
