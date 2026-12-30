import { IsEmail, IsPhoneNumber } from 'class-validator';
import {
  BeforeInsert,
  Column,
  Entity,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  UpdateDateColumn
} from 'typeorm';
import type { OrganizerPermissions, UserRole, UserRoleHistory } from '../auth/rbac.js';
import { generatePublicId, PUBLIC_ID_PREFIXES } from '../common/public-id.util.js';

@Entity()
export class User {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'public_id', type: 'varchar', length: 32, unique: true, nullable: true })
  publicId: string | null;

  @Column({ unique: true })
  @IsEmail()
  email: string;

  @Column({ unique: true })
  @IsPhoneNumber('IN')
  phone: string;

  @Column()
  password: string;

  @Column({ name: 'first_name',nullable: true })
  firstName: string;

  @Column({ name: 'last_name',nullable: true })
  lastName: string;

  @Column({ nullable: true })
  gender: string;

  @Column({ nullable: true })
  city: string;

  @Column({ type: 'varchar', nullable: true })
  company: string | null;

  @Column({ name: 'email_verified', default: false })
  emailVerified: boolean;

  @Column({ name: 'phone_verified', default: false })
  phoneVerified: boolean;

  @Column({ default: 'user' })
  role: UserRole;

  @Column({ name: 'is_active', default: true })
  isActive: boolean;

  @Column({ type: 'jsonb', nullable: true })
  permissions: OrganizerPermissions | null;

  @Column({ name: 'role_history', type: 'jsonb', nullable: true })
  roleHistory: UserRoleHistory | null;

  @Column({ name: 'managed_by_admin_id', type: 'int', nullable: true })
  managedByAdminId: number | null;

  @Column({ name: 'token_version', type: 'int', default: 0 })
  tokenVersion: number;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @BeforeInsert()
  ensurePublicId() {
    if (!this.publicId) {
      this.publicId = generatePublicId(PUBLIC_ID_PREFIXES.user);
    }
  }
}
