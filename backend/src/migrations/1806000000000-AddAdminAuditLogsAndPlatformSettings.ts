import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddAdminAuditLogsAndPlatformSettings1806000000000
  implements MigrationInterface
{
  name = 'AddAdminAuditLogsAndPlatformSettings1806000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "admin_audit_logs" (
        "id" SERIAL NOT NULL,
        "actor_id" integer NULL,
        "actor_name" varchar(160) NULL,
        "actor_email" varchar(200) NULL,
        "actor_role" varchar(32) NOT NULL DEFAULT 'super_admin',
        "action" varchar(64) NOT NULL,
        "target_type" varchar(40) NOT NULL,
        "target_id" integer NULL,
        "target_public_id" varchar(40) NULL,
        "target_label" varchar(200) NULL,
        "summary" text NOT NULL,
        "metadata" jsonb NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_admin_audit_logs_id" PRIMARY KEY ("id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_admin_audit_logs_created_at"
      ON "admin_audit_logs" ("created_at")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_admin_audit_logs_action"
      ON "admin_audit_logs" ("action")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "platform_settings" (
        "id" integer NOT NULL DEFAULT 1,
        "booking_hold_minutes" integer NOT NULL DEFAULT 10,
        "max_tickets_per_booking" integer NOT NULL DEFAULT 10,
        "bookings_paused" boolean NOT NULL DEFAULT false,
        "maintenance_notice" varchar(300) NULL,
        "default_organizer_permissions" jsonb NULL,
        "updated_by_admin_id" integer NULL,
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_platform_settings_id" PRIMARY KEY ("id")
      )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "platform_settings"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_admin_audit_logs_action"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_admin_audit_logs_created_at"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "admin_audit_logs"`);
  }
}
