import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

@Entity('admin_audit_logs')
@Index('idx_admin_audit_logs_created_at', ['createdAt'])
@Index('idx_admin_audit_logs_action', ['action'])
export class AdminAuditLog {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'actor_id', type: 'int', nullable: true })
  actorId: number | null;

  @Column({ name: 'actor_name', type: 'varchar', length: 160, nullable: true })
  actorName: string | null;

  @Column({ name: 'actor_email', type: 'varchar', length: 200, nullable: true })
  actorEmail: string | null;

  @Column({ name: 'actor_role', type: 'varchar', length: 32, default: 'super_admin' })
  actorRole: string;

  @Column({ type: 'varchar', length: 64 })
  action: string;

  @Column({ name: 'target_type', type: 'varchar', length: 40 })
  targetType: string;

  @Column({ name: 'target_id', type: 'int', nullable: true })
  targetId: number | null;

  @Column({ name: 'target_public_id', type: 'varchar', length: 40, nullable: true })
  targetPublicId: string | null;

  @Column({ name: 'target_label', type: 'varchar', length: 200, nullable: true })
  targetLabel: string | null;

  @Column({ type: 'text' })
  summary: string;

  @Column({ type: 'jsonb', nullable: true })
  metadata: Record<string, unknown> | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
