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
import type { EventEntity } from './event.entity.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

export const EVENT_HIGHLIGHT_CATEGORIES = [
  'sponsor',
  'chief_guest',
  'anchor',
  'celebrity',
  'speaker',
  'special_guest',
] as const;

export type EventHighlightCategory = (typeof EVENT_HIGHLIGHT_CATEGORIES)[number];

@Entity('event_highlights')
@Index('idx_event_highlights_event_sort', ['eventId', 'sortOrder'])
export class EventHighlight {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 32, unique: true, nullable: true })
  publicId: string | null;

  @Column({ name: 'event_id', type: 'int' })
  eventId: number;

  @ManyToOne('EventEntity', 'highlights', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'event_id' })
  event: EventEntity;

  @Column({ type: 'varchar', length: 32, default: 'sponsor' })
  category: EventHighlightCategory;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ name: 'role_title', type: 'varchar', length: 120, nullable: true })
  roleTitle: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'image_url', type: 'varchar', length: 500, nullable: true })
  imageUrl: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'is_active', type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @BeforeInsert()
  ensurePublicId() {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.highlight);
    }
  }
}
