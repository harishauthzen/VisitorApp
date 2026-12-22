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
} from 'class-validator';
import { NoEmoji } from '../../common/emojiValidator.decorator.js';

export class CreateGateStaffDto {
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
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  assignedEventIds?: number[] | null;

  @IsOptional()
  @IsBoolean()
  canViewScanHistory?: boolean;
}

export class UpdateGateStaffDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsArray()
  @IsInt({ each: true })
  @Min(1, { each: true })
  assignedEventIds?: number[] | null;

  @IsOptional()
  @IsBoolean()
  canScanQr?: boolean;

  @IsOptional()
  @IsBoolean()
  canViewScanHistory?: boolean;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
