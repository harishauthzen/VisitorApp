import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { EventEntity } from './event.entity.js';
import type { EventRegistration } from './event-registration.entity.js';

@Entity('qr_scan_history')
@Index('idx_qr_scan_history_scanned_at', ['scannedAt'])
@Index('idx_qr_scan_history_event_id', ['eventId'])
@Index('idx_qr_scan_history_registration_id', ['registrationId'])
@Index('idx_qr_scan_history_deleted_at', ['deletedAt'])
export class QrScanHistory {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'registration_id', type: 'int', nullable: true })
  registrationId: number | null;

  @ManyToOne('EventRegistration', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'registration_id' })
  registration: EventRegistration | null;

  @Column({ name: 'event_id', type: 'int', nullable: true })
  eventId: number | null;

  @ManyToOne('EventEntity', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'event_id' })
  event: EventEntity | null;

  @Column({ name: 'pass_id', type: 'int', nullable: true })
  passId: number | null;

  @Column({ name: 'scanned_by_admin_id', type: 'int', nullable: true })
  scannedByAdminId: number | null;

  @Column({ name: 'attendee_name', type: 'varchar' })
  attendeeName: string;

  @Column({ type: 'varchar', nullable: true })
  email: string | null;

  @Column({ type: 'varchar', nullable: true })
  phone: string | null;

  @Column({ name: 'event_name_snapshot', type: 'varchar' })
  eventNameSnapshot: string;

  @Column({ name: 'pass_name_snapshot', type: 'varchar' })
  passNameSnapshot: string;

  @Column({ name: 'selected_date', type: 'date', nullable: true })
  selectedDate: string | null;

  @Column({ name: 'slot_start_time_snapshot', type: 'time', nullable: true })
  slotStartTimeSnapshot: string | null;

  @Column({ name: 'slot_end_time_snapshot', type: 'time', nullable: true })
  slotEndTimeSnapshot: string | null;

  @Column({ type: 'int', default: 1 })
  quantity: number;

  @Column({ name: 'scan_number', type: 'int', default: 1 })
  scanNumber: number;

  @Column({ name: 'scan_result', type: 'varchar', length: 20, default: 'allowed' })
  scanResult: 'allowed' | 'repeated';

  @CreateDateColumn({ name: 'scanned_at', type: 'timestamptz' })
  scannedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}
