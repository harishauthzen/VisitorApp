import {
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

export class CreateQuotaRequestDto {
  @IsInt()
  @Min(1)
  @Max(1000)
  requestedLimit: number;

  @IsNotEmpty()
  @IsString()
  @MinLength(5)
  @MaxLength(600)
  reason: string;
}

export class ReviewQuotaRequestDto {
  @IsIn(['approved', 'declined'])
  decision: 'approved' | 'declined';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  approvedLimit?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reviewNote?: string;
}
