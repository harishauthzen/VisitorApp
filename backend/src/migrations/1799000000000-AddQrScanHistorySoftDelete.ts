import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddQrScanHistorySoftDelete1799000000000 implements MigrationInterface {
  name = 'AddQrScanHistorySoftDelete1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_deleted_at"
      ON "qr_scan_history" ("deleted_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_qr_scan_history_deleted_at"`);
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
      DROP COLUMN IF EXISTS "deleted_at"
    `);
  }
}
