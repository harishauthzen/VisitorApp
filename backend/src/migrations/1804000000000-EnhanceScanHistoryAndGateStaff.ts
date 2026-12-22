import { MigrationInterface, QueryRunner } from 'typeorm';

export class EnhanceScanHistoryAndGateStaff1804000000000 implements MigrationInterface {
  name = 'EnhanceScanHistoryAndGateStaff1804000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
        ADD COLUMN IF NOT EXISTS "failure_reason" varchar(64) NULL,
        ADD COLUMN IF NOT EXISTS "verification_method" varchar(24) NOT NULL DEFAULT 'camera',
        ADD COLUMN IF NOT EXISTS "input_token_preview" varchar(64) NULL
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_scanned_by" ON "qr_scan_history" ("scanned_by_admin_id")`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_result" ON "qr_scan_history" ("scan_result")`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_qr_scan_history_result"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_qr_scan_history_scanned_by"`);
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
        DROP COLUMN IF EXISTS "input_token_preview",
        DROP COLUMN IF EXISTS "verification_method",
        DROP COLUMN IF EXISTS "failure_reason"
    `);
  }
}
