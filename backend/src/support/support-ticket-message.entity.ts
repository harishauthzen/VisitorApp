import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { User } from '../users/user.entity.js';
import type { SupportTicket } from './support-ticket.entity.js';

@Entity('support_ticket_messages')
@Index('idx_support_ticket_messages_ticket_id', ['ticketId'])
@Index('idx_support_ticket_messages_created_at', ['createdAt'])
export class SupportTicketMessage {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'ticket_id', type: 'int' })
  ticketId: number;

  @ManyToOne('SupportTicket', 'messages', { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'ticket_id' })
  ticket?: SupportTicket;

  @Column({ name: 'sender_id', type: 'int', nullable: true })
  senderId: number | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'sender_id' })
  sender?: User | null;

  @Column({ name: 'sender_role', type: 'varchar', length: 32, default: 'organizer' })
  senderRole: string;

  @Column({ name: 'sender_name', type: 'varchar', length: 160, nullable: true })
  senderName: string | null;

  @Column({ name: 'sender_email', type: 'varchar', length: 200, nullable: true })
  senderEmail: string | null;

  @Column({ type: 'text' })
  body: string;

  @Column({ name: 'attachment_url', type: 'varchar', length: 1000, nullable: true })
  attachmentUrl: string | null;

  @Column({ name: 'is_internal', type: 'boolean', default: false })
  isInternal: boolean;

  @Column({ name: 'is_system_event', type: 'boolean', default: false })
  isSystemEvent: boolean;

  @Column({ name: 'reply_to_message_id', type: 'int', nullable: true })
  replyToMessageId: number | null;

  @ManyToOne('SupportTicketMessage', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'reply_to_message_id' })
  replyToMessage?: SupportTicketMessage | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
