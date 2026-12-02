import { IsBoolean, IsDateString, IsOptional, Matches } from 'class-validator';

export class UpdateEventTimeSlotDto {
  @IsOptional()
  @IsDateString()
  slotDate?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Start time must use HH:mm format',
  })
  startTime?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'End time must use HH:mm format',
  })
  endTime?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
