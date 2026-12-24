import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  EVENT_HIGHLIGHT_CATEGORIES,
  type EventHighlightCategory,
} from '../event-highlight.entity.js';

export class ToggleEventHighlightsDto {
  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  password?: string;
}

export class VerifyHighlightsPasswordDto {
  @IsNotEmpty({ message: 'Please enter your account password to continue' })
  @IsString()
  @MaxLength(200)
  password: string;
}

export class CreateEventHighlightDto {
  @IsIn(EVENT_HIGHLIGHT_CATEGORIES)
  category: EventHighlightCategory;

  @IsNotEmpty({ message: 'Name is required' })
  @IsString()
  @MaxLength(120)
  name: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  roleTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateEventHighlightDto {
  @IsOptional()
  @IsIn(EVENT_HIGHLIGHT_CATEGORIES)
  category?: EventHighlightCategory;

  @IsOptional()
  @IsNotEmpty({ message: 'Name cannot be empty' })
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  roleTitle?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(9999)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
