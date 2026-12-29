import {
  BeforeInsert,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import { EventEntity } from '../events/event.entity.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';
import type { SupportTicketMessage } from './support-ticket-message.entity.js';

export type SupportTicketCategory =
  | 'bug'
  | 'permission'
  | 'event_change'
  | 'scanner'
  | 'account_other';

export type SupportTicketPriority = 'low' | 'normal' | 'high' | 'urgent';

export type SupportTicketStatus =
  | 'open'
  | 'in_progress'
  | 'waiting_on_requester'
  | 'resolved'
  | 'closed';

@Entity('support_tickets')
@Index('idx_support_tickets_requester_id', ['requesterId'])
@Index('idx_support_tickets_parent_organizer_id', ['parentOrganizerId'])
@Index('idx_support_tickets_status', ['status'])
@Index('idx_support_tickets_priority', ['priority'])
@Index('idx_support_tickets_last_activity_at', ['lastActivityAt'])
export class SupportTicket {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 24, unique: true, nullable: true })
  publicId: string | null;

  @Column({ name: 'requester_id', type: 'int' })
  requesterId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'requester_id' })
  requester?: User;

  @Column({ name: 'requester_role', type: 'varchar', length: 24 })
  requesterRole: 'organizer' | 'gate_staff';

  @Column({ name: 'parent_organizer_id', type: 'int', nullable: true })
  parentOrganizerId: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'parent_organizer_id' })
  parentOrganizer?: User | null;

  @Column({ type: 'varchar', length: 32, default: 'bug' })
  category: SupportTicketCategory;

  @Column({ type: 'varchar', length: 16, default: 'normal' })
  priority: SupportTicketPriority;

  @Column({ type: 'varchar', length: 32, default: 'open' })
  status: SupportTicketStatus;

  @Column({ type: 'varchar', length: 160 })
  subject: string;

  @Column({ type: 'text' })
  description: string;

  @Column({ name: 'related_event_id', type: 'int', nullable: true })
  relatedEventId: number | null;

  @ManyToOne(() => EventEntity, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'related_event_id' })
  relatedEvent?: EventEntity | null;

  @Column({ name: 'related_ref', type: 'varchar', length: 64, nullable: true })
  relatedRef: string | null;

  @Column({ name: 'requested_permission', type: 'varchar', length: 64, nullable: true })
  requestedPermission: string | null;

  @Column({ name: 'unread_by_admin', type: 'boolean', default: true })
  unreadByAdmin: boolean;

  @Column({ name: 'unread_by_requester', type: 'boolean', default: false })
  unreadByRequester: boolean;

  @Column({ name: 'unread_by_organizer', type: 'boolean', default: false })
  unreadByOrganizer: boolean;

  @Column({ name: 'resolved_by_id', type: 'int', nullable: true })
  resolvedById: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'resolved_by_id' })
  resolvedBy?: User | null;

  @Column({ name: 'resolved_at', type: 'timestamptz', nullable: true })
  resolvedAt: Date | null;

  @Column({ name: 'closed_at', type: 'timestamptz', nullable: true })
  closedAt: Date | null;

  @Column({ name: 'last_activity_at', type: 'timestamptz', default: () => 'CURRENT_TIMESTAMP' })
  lastActivityAt: Date;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @OneToMany('SupportTicketMessage', 'ticket')
  messages?: SupportTicketMessage[];

  @BeforeInsert()
  ensurePublicId(): void {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.supportTicket);
    }
    if (!this.lastActivityAt) {
      this.lastActivityAt = new Date();
    }
  }
}
