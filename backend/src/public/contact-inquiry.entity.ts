import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

export type ContactInquiryCategory =
  | 'general'
  | 'booking'
  | 'organizer'
  | 'technical'
  | 'privacy';

export type ContactInquiryStatus = 'open' | 'in_progress' | 'resolved';

@Entity('contact_inquiries')
@Index('idx_contact_inquiries_status_created', ['status', 'createdAt'])
export class ContactInquiry {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 32, unique: true })
  publicId: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 180 })
  email: string;

  @Column({ type: 'varchar', length: 32, nullable: true })
  phone: string | null;

  @Column({ type: 'varchar', length: 32, default: 'general' })
  category: ContactInquiryCategory;

  @Column({ type: 'varchar', length: 160 })
  subject: string;

  @Column({ type: 'text' })
  message: string;

  @Column({ name: 'reference_code', type: 'varchar', length: 64, nullable: true })
  referenceCode: string | null;

  @Column({ type: 'varchar', length: 24, default: 'open' })
  status: ContactInquiryStatus;

  @Column({ name: 'ip_address', type: 'varchar', length: 64, nullable: true })
  ipAddress: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @BeforeInsert()
  ensurePublicId() {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.contactInquiry);
    }
  }
}
