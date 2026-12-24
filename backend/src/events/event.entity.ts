import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';

import type { EventPass } from './event-pass.entity.js';
import type { EventTimeSlot } from './event-time-slot.entity.js';
import type { EventHighlight } from './event-highlight.entity.js';
import type { BookingMode } from './event-state.js';
import type { User } from '../users/user.entity.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

@Entity('events')
export class EventEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 32, unique: true, nullable: true })
  publicId: string | null;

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

  @Column({ name: 'highlights_enabled', type: 'boolean', default: false })
  highlightsEnabled: boolean;

  @Column({ name: 'card_image_url', type: 'varchar', length: 500, nullable: true })
  cardImageUrl: string | null;

  @Column({ name: 'banner_image_url', type: 'varchar', length: 500, nullable: true })
  bannerImageUrl: string | null;

  @Column({ name: 'organizer_id', type: 'int', nullable: true })
  organizerId: number | null;

  @ManyToOne('User', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'organizer_id' })
  organizer?: User | null;

  @OneToMany('EventPass', 'event')
  passes: EventPass[];

  @OneToMany('EventTimeSlot', 'event')
  timeSlots: EventTimeSlot[];

  @OneToMany('EventHighlight', 'event')
  highlights: EventHighlight[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @DeleteDateColumn({ name: 'deleted_at', nullable: true })
  deletedAt: Date | null;

  @BeforeInsert()
  ensurePublicId() {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.event);
    }
  }
}