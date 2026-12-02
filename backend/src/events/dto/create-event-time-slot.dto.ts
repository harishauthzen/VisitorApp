import { IsDateString, IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class CreateEventTimeSlotDto {
  @IsNotEmpty()
  @IsDateString()
  slotDate: string;

  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Start time must use HH:mm format',
  })
  startTime: string;

  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'End time must use HH:mm format',
  })
  endTime: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timeZone?: string;
}
