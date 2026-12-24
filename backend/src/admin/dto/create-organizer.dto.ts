import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { NoEmoji } from '../../common/emojiValidator.decorator.js';

export class OrganizerPermissionsDto {
  @IsOptional()
  @IsBoolean()
  canCreateEvents?: boolean;

  @IsOptional()
  @IsBoolean()
  canPublishEvents?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsInt()
  @Min(0)
  maxActiveEvents?: number | null;

  @IsOptional()
  @IsBoolean()
  canUseTimeSlots?: boolean;

  @IsOptional()
  @IsBoolean()
  canUseDynamicPricing?: boolean;

  @IsOptional()
  @IsBoolean()
  canManageHighlights?: boolean;

  @IsOptional()
  @IsBoolean()
  canScanQr?: boolean;

  @IsOptional()
  @IsBoolean()
  canViewScanHistory?: boolean;

  @IsOptional()
  @IsBoolean()
  canDeleteRecords?: boolean;

  @IsOptional()
  @IsBoolean()
  canDeleteScanHistory?: boolean;

  @IsOptional()
  @IsBoolean()
  canPermanentlyDelete?: boolean;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  assignedEventIds?: number[] | null;
}

export class CreateOrganizerDto {
  @IsEmail()
  @IsNotEmpty()
  email: string;

  @IsNotEmpty()
  @IsString()
  @Matches(/^\+?\d{10,15}$/, {
    message: 'Phone number must contain 10 to 15 digits (optional leading +)',
  })
  phone: string;

  @IsNotEmpty()
  @IsString()
  @MinLength(8)
  @MaxLength(100)
  password: string;

  @IsNotEmpty()
  @IsString()
  @NoEmoji()
  @MinLength(2)
  @MaxLength(50)
  firstName: string;

  @IsNotEmpty()
  @IsString()
  @NoEmoji()
  @MinLength(2)
  @MaxLength(50)
  lastName: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  company?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  city?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => OrganizerPermissionsDto)
  permissions?: OrganizerPermissionsDto;
}
