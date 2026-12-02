import { IsBoolean, IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { NoEmoji } from '../../common/emojiValidator.decorator.js';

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
  @IsString()
  @MaxLength(100)
  timeZone?: string;

  @IsOptional()
  @IsBoolean()
  timeSlotsEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  dynamicPricingEnabled?: boolean;
}
