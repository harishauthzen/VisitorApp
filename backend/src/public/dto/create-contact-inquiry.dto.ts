import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import type {
  ContactInquiryCategory,
  ContactInquiryStatus,
} from '../contact-inquiry.entity.js';

export const CONTACT_INQUIRY_CATEGORIES: ContactInquiryCategory[] = [
  'general',
  'booking',
  'organizer',
  'technical',
  'privacy',
];

export const CONTACT_INQUIRY_STATUSES: ContactInquiryStatus[] = [
  'open',
  'in_progress',
  'resolved',
];

export class CreateContactInquiryDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsEmail()
  @MaxLength(180)
  email: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  phone?: string;

  @IsIn(CONTACT_INQUIRY_CATEGORIES)
  category: ContactInquiryCategory;

  @IsString()
  @MinLength(4)
  @MaxLength(160)
  subject: string;

  @IsString()
  @MinLength(12)
  @MaxLength(3000)
  message: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  referenceCode?: string;
}

export class UpdateContactInquiryStatusDto {
  @IsIn(CONTACT_INQUIRY_STATUSES)
  status: ContactInquiryStatus;
}
