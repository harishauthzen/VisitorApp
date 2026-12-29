import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';

export const SUPPORT_CATEGORIES = [
  'bug',
  'permission',
  'event_change',
  'scanner',
  'account_other',
] as const;

export const SUPPORT_PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const;

export const SUPPORT_STATUSES = [
  'open',
  'in_progress',
  'waiting_on_requester',
  'resolved',
  'closed',
] as const;

export class CreateSupportTicketDto {
  @IsString()
  @MinLength(4, { message: 'Subject must be at least 4 characters long.' })
  @MaxLength(160, { message: 'Subject cannot exceed 160 characters.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  subject: string;

  @IsString()
  @MinLength(10, { message: 'Please describe your issue in at least 10 characters.' })
  @MaxLength(4000, { message: 'Description cannot exceed 4000 characters.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  description: string;

  @IsOptional()
  @IsIn(SUPPORT_CATEGORIES)
  category?: (typeof SUPPORT_CATEGORIES)[number];

  @IsOptional()
  @IsIn(SUPPORT_PRIORITIES)
  priority?: (typeof SUPPORT_PRIORITIES)[number];

  @IsOptional()
  @Transform(({ value }) => {
    if (value === '' || value === null || value === undefined) return undefined;
    return String(value).trim();
  })
  @IsString()
  @MaxLength(40)
  relatedEventId?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined))
  @IsString()
  @MaxLength(64)
  relatedRef?: string;

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined))
  @IsString()
  @MaxLength(64)
  requestedPermission?: string;
}

export class ReplySupportTicketDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000, { message: 'Message cannot exceed 4000 characters.' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  body?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true' || value === '1')
  @IsBoolean()
  isInternal?: boolean;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === '' || value === null || value === undefined) return undefined;
    const n = Number(value);
    return Number.isInteger(n) && n > 0 ? n : undefined;
  })
  @IsInt()
  @Min(1)
  replyToMessageId?: number;
}

export class UpdateSupportTicketDto {
  @IsOptional()
  @IsIn(SUPPORT_STATUSES)
  status?: (typeof SUPPORT_STATUSES)[number];

  @IsOptional()
  @IsIn(SUPPORT_PRIORITIES)
  priority?: (typeof SUPPORT_PRIORITIES)[number];

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() || undefined : undefined))
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class BulkDeleteSupportTicketsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Type(() => Number)
  @IsInt({ each: true })
  ids: number[];
}

export class PurgeClosedSupportTicketsDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(3650)
  olderThanDays?: number;
}
