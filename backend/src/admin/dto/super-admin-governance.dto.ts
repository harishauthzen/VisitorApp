import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { NoEmoji } from '../../common/emojiValidator.decorator.js';
import { OrganizerPermissionsDto } from './create-organizer.dto.js';

export class UpdateOrganizerProfileDto {
  @IsOptional()
  @IsString()
  @NoEmoji()
  @MinLength(2)
  @MaxLength(50)
  firstName?: string;

  @IsOptional()
  @IsString()
  @NoEmoji()
  @MinLength(2)
  @MaxLength(50)
  lastName?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\+?\d{10,15}$/, {
    message: 'Phone number must contain 10 to 15 digits (optional leading +)',
  })
  phone?: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(120)
  company?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(80)
  city?: string | null;
}

export class AdminResetUserPasswordDto {
  @IsNotEmpty({ message: 'New password is required' })
  @IsString()
  @MinLength(8, { message: 'New password must be at least 8 characters' })
  @MaxLength(100)
  newPassword: string;

  @IsNotEmpty({ message: 'Enter your Super Admin password to confirm' })
  @IsString()
  @MaxLength(200)
  adminPassword: string;
}

export class UpdatePlatformSettingsDto {
  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(120)
  bookingHoldMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(50)
  maxTicketsPerBooking?: number;

  @IsOptional()
  @IsBoolean()
  bookingsPaused?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(300)
  maintenanceNotice?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => OrganizerPermissionsDto)
  defaultOrganizerPermissions?: OrganizerPermissionsDto;

  @IsOptional()
  @IsBoolean()
  resetOnboardingDefaults?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  adminPassword?: string;
}

export class BulkDeleteAuditLogsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids: number[];
}

export class PurgeAuditLogsDto {
  @IsInt()
  @Min(0)
  @Max(3650)
  olderThanDays: number;

  @IsNotEmpty({ message: 'Enter your Super Admin password to confirm' })
  @IsString()
  @MaxLength(200)
  adminPassword: string;
}

export class SendTestEmailDto {
  @IsOptional()
  @IsEmail()
  @MaxLength(180)
  to?: string;
}
