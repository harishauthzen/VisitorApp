import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddPartialGroupCheckIn1809000000000 implements MigrationInterface {
  name = 'AddPartialGroupCheckIn1809000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      ADD COLUMN IF NOT EXISTS "checked_in_count" integer NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      UPDATE "event_registrations"
      SET "checked_in_count" = GREATEST(1, COALESCE("quantity", 1))
      WHERE "isCheckedIn" = true AND "checked_in_count" = 0
    `);

    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      ADD COLUMN IF NOT EXISTS "admitted_count" integer NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      ADD COLUMN IF NOT EXISTS "checked_in_after" integer NULL
    `);

    await queryRunner.query(`
      UPDATE "qr_scan_history"
      SET
        "admitted_count" = GREATEST(1, COALESCE("quantity", 1)),
        "checked_in_after" = GREATEST(1, COALESCE("quantity", 1))
      WHERE "scan_result" = 'allowed' AND "admitted_count" = 0
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      DROP COLUMN IF EXISTS "checked_in_after"
    `);

    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      DROP COLUMN IF EXISTS "admitted_count"
    `);

    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      DROP COLUMN IF EXISTS "checked_in_count"
    `);
  }
}
