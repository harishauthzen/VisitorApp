import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { NoEmoji } from '../../common/emojiValidator.decorator.js';
import { VALID_BOOKING_MODES, type BookingMode } from '../event-state.js';

export class CreateEventDto {
  @IsNotEmpty()
  @IsString()
  @NoEmoji()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @NoEmoji()
  location?: string;

  @IsNotEmpty()
  @IsDateString()
  startDate: string;

  @IsNotEmpty()
  @IsDateString()
  endDate: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsDateString()
  bookingStartDate?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null && value !== '')
  @IsDateString()
  bookingEndDate?: string | null;

  @IsOptional()
  @IsIn(VALID_BOOKING_MODES)
  bookingMode?: BookingMode;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timeZone?: string;

  @IsOptional()
  @IsBoolean()
  timeSlotsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  dynamicPricingEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  highlightsEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  highlightsPassword?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  organizerId?: number;
}
