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

export type NotificationCategory =
  | 'support'
  | 'booking'
  | 'approval'
  | 'checkin'
  | 'system';

export type NotificationSeverity = 'info' | 'success' | 'warning' | 'urgent';

@Entity('notifications')
@Index('idx_notifications_user_read_created', ['userId', 'isRead', 'createdAt'])
@Index('idx_notifications_user_created', ['userId', 'createdAt'])
export class NotificationEntity {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'user_id', type: 'int' })
  userId: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user?: User;

  @Column({ type: 'varchar', length: 64 })
  type: string;

  @Column({ type: 'varchar', length: 24, default: 'system' })
  category: NotificationCategory;

  @Column({ type: 'varchar', length: 16, default: 'info' })
  severity: NotificationSeverity;

  @Column({ type: 'varchar', length: 180 })
  title: string;

  @Column({ type: 'text' })
  message: string;

  @Column({ name: 'action_url', type: 'varchar', length: 300, nullable: true })
  actionUrl: string | null;

  @Column({ name: 'entity_ref', type: 'varchar', length: 64, nullable: true })
  entityRef: string | null;

  @Column({ name: 'actor_name', type: 'varchar', length: 160, nullable: true })
  actorName: string | null;

  @Column({ name: 'is_read', type: 'boolean', default: false })
  isRead: boolean;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
