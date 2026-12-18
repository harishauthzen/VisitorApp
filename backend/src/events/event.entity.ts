import {
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { EventPass } from './event-pass.entity.js';
import type { EventTimeSlot } from './event-time-slot.entity.js';
import type { BookingMode } from './event-state.js';

@Entity('events')
export class EventEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column()
  name: string;

  @Column({ nullable: true })
  description?: string;

  @Column({ nullable: true })
  location?: string;

  @Column({ type: 'timestamp' })
  startDate: Date;

  @Column({ type: 'timestamp' })
  endDate: Date;

  @Column({ name: 'booking_start_date', type: 'timestamptz', nullable: true })
  bookingStartDate: Date | null;

  @Column({ name: 'booking_end_date', type: 'timestamptz', nullable: true })
  bookingEndDate: Date | null;

  @Column({ name: 'booking_mode', type: 'varchar', length: 20, default: 'auto' })
  bookingMode: BookingMode;

  @Column({ name: 'is_published', type: 'boolean', default: true })
  isPublished: boolean;

  @Column({ name: 'time_zone', type: 'varchar', length: 100, nullable: true })
  timeZone: string | null;

  @Column({ default: true })
  isActive: boolean;

  @Column({ name: 'time_slots_enabled', default: false })
  timeSlotsEnabled: boolean;

  @Column({ name: 'dynamic_pricing_enabled', default: false })
  dynamicPricingEnabled: boolean;

  @OneToMany('EventPass', 'event')
  passes: EventPass[];

  @OneToMany('EventTimeSlot', 'event')
  timeSlots: EventTimeSlot[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;
}