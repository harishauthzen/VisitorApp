import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

export type QuotaRequestStatus = 'pending' | 'approved' | 'declined';

@Entity('quota_requests')
@Index('idx_quota_requests_organizer_id', ['organizerId'])
@Index('idx_quota_requests_status', ['status'])
@Index('idx_quota_requests_created_at', ['createdAt'])
export class QuotaRequest {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 24, unique: true, nullable: true })
  publicId: string | null;

  @Column({ name: 'organizer_id', type: 'int' })
  organizerId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'organizer_id' })
  organizer?: User;

  @Column({ name: 'current_limit', type: 'int', nullable: true })
  currentLimit: number | null;

  @Column({ name: 'requested_limit', type: 'int' })
  requestedLimit: number;

  @Column({ name: 'approved_limit', type: 'int', nullable: true })
  approvedLimit: number | null;

  @Column({ type: 'text' })
  reason: string;

  @Column({ type: 'varchar', length: 24, default: 'pending' })
  status: QuotaRequestStatus;

  @Column({ name: 'reviewed_by_admin_id', type: 'int', nullable: true })
  reviewedByAdminId: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reviewed_by_admin_id' })
  reviewedByAdmin?: User | null;

  @Column({ name: 'review_note', type: 'text', nullable: true })
  reviewNote: string | null;

  @Column({ name: 'reviewed_at', type: 'timestamptz', nullable: true })
  reviewedAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @BeforeInsert()
  ensurePublicId(): void {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.quotaRequest);
    }
  }
}
