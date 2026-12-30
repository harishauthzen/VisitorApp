import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { EventEntity } from './event.entity.js';
import type { EventPass } from './event-pass.entity.js';
import type { EventTimeSlot } from './event-time-slot.entity.js';
import type { User } from '../users/user.entity.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

@Entity('event_registrations')
export class EventRegistration {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 32, unique: true, nullable: true })
  publicId: string | null;

  @Column({ name: 'attendee_name' })
  attendeeName: string;

  @Column({ nullable: true })
  email?: string;

  @Column({ nullable: true })
  phone?: string;

  @Column({ default: 1 })
  quantity: number;

  @Column({ type: 'date', name: 'selected_date' })
  selectedDate: string;

  @Column({
    type: 'decimal',
    precision: 10,
    scale: 2,
    default: 0,
  })
  amount: number;

  @Column({ default: 'pending' })
  status: 'confirmed' | 'pending' | 'cancelled';

  @Column({ name: 'hold_expires_at', type: 'timestamptz', nullable: true })
  holdExpiresAt: Date | null;

  @Column({ name: 'user_id' })
  userId: number;

  @ManyToOne('User', 'registrations', {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'user_id' })
  user: User;

  // Original event relationship.
  // Nullable because the event may be permanently deleted.
  @Column({ name: 'event_id', nullable: true })
  eventId: number | null;

  @ManyToOne('EventEntity', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'event_id' })
  event: EventEntity | null;

  // Original pass relationship.
  // Nullable because the pass may be permanently deleted.
  @Column({ name: 'pass_id', nullable: true })
  passId: number | null;

  @ManyToOne('EventPass', 'registrations', {
    onDelete: 'SET NULL',
    nullable: true,
  })
  @JoinColumn({ name: 'pass_id' })
  pass: EventPass | null;

  @Column({ name: 'time_slot_id', nullable: true })
  timeSlotId: number | null;

  @ManyToOne('EventTimeSlot', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'time_slot_id' })
  timeSlot: EventTimeSlot | null;

  @Column({ name: 'slot_start_time_snapshot', type: 'time', nullable: true })
  slotStartTimeSnapshot: string | null;

  @Column({ name: 'slot_end_time_snapshot', type: 'time', nullable: true })
  slotEndTimeSnapshot: string | null;

  // Historical snapshots
  @Column({ type: 'varchar', nullable: true })
  eventNameSnapshot: string | null;

  @Column({ type: 'varchar', nullable: true })
  passNameSnapshot: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  passPriceSnapshot: string | null;

  @Column({ name: 'base_price_snapshot', type: 'decimal', precision: 10, scale: 2, nullable: true })
  basePriceSnapshot: string | null;

  @Column({ name: 'price_increase_percent_snapshot', type: 'int', nullable: true })
  priceIncreasePercentSnapshot: number | null;

  @Column({ type: 'varchar', unique: true, nullable: true })
  qrToken: string | null;

  @Column({ default: false })
  isCheckedIn: boolean;

  @Column({ name: 'checked_in_count', type: 'int', default: 0 })
  checkedInCount: number;

  @Column({ type: 'int', default: 0 })
  scanCount: number;

  @Column({ name: 'reminder_24h_sent_at', type: 'timestamptz', nullable: true })
  reminder24hSentAt: Date | null;

  @Column({ name: 'reminder_2h_sent_at', type: 'timestamptz', nullable: true })
  reminder2hSentAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;

  @BeforeInsert()
  ensurePublicId() {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.registration);
    }
  }
}