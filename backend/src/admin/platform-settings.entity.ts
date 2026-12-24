import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { OrganizerPermissions } from '../auth/rbac.js';

@Entity('platform_settings')
export class PlatformSettings {
  @PrimaryColumn({ type: 'int', default: 1 })
  id: number;

  @Column({ name: 'booking_hold_minutes', type: 'int', default: 10 })
  bookingHoldMinutes: number;

  @Column({ name: 'max_tickets_per_booking', type: 'int', default: 10 })
  maxTicketsPerBooking: number;

  @Column({ name: 'bookings_paused', type: 'boolean', default: false })
  bookingsPaused: boolean;

  @Column({ name: 'maintenance_notice', type: 'varchar', length: 300, nullable: true })
  maintenanceNotice: string | null;

  @Column({ name: 'default_organizer_permissions', type: 'jsonb', nullable: true })
  defaultOrganizerPermissions: Partial<OrganizerPermissions> | null;

  @Column({ name: 'updated_by_admin_id', type: 'int', nullable: true })
  updatedByAdminId: number | null;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
