import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class BulkCreateTimeSlotsDto {
  @IsNotEmpty()
  @IsDateString()
  startDate: string;

  @IsNotEmpty()
  @IsDateString()
  endDate: string;

  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Daily start time must use HH:mm format',
  })
  dayStartTime: string;

  @IsNotEmpty()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Daily end time must use HH:mm format',
  })
  dayEndTime: string;

  @IsInt()
  @Min(15)
  @Max(480)
  durationMinutes: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(180)
  breakMinutes?: number;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  timeZone?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  daysOfWeek?: number[];

  @IsOptional()
  @IsBoolean()
  alignBoundaryDays?: boolean;

  @IsOptional()
  @IsBoolean()
  skipStartedSlots?: boolean;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Opening day start time must use HH:mm format',
  })
  firstDayStartTime?: string;

  @IsOptional()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, {
    message: 'Opening day end time must use HH:mm format',
  })
  firstDayEndTime?: string;
}
