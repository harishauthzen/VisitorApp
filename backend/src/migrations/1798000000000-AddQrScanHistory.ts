import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddQrScanHistory1798000000000 implements MigrationInterface {
  name = 'AddQrScanHistory1798000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "qr_scan_history" (
        "id" SERIAL PRIMARY KEY,
        "registration_id" integer NULL REFERENCES "event_registrations"("id") ON DELETE SET NULL,
        "event_id" integer NULL REFERENCES "events"("id") ON DELETE SET NULL,
        "pass_id" integer NULL,
        "scanned_by_admin_id" integer NULL,
        "attendee_name" varchar NOT NULL,
        "email" varchar NULL,
        "phone" varchar NULL,
        "event_name_snapshot" varchar NOT NULL,
        "pass_name_snapshot" varchar NOT NULL,
        "selected_date" date NULL,
        "slot_start_time_snapshot" time NULL,
        "slot_end_time_snapshot" time NULL,
        "quantity" integer NOT NULL DEFAULT 1,
        "scan_number" integer NOT NULL DEFAULT 1,
        "scan_result" varchar(20) NOT NULL DEFAULT 'allowed',
        "scanned_at" timestamptz NOT NULL DEFAULT now()
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_scanned_at"
      ON "qr_scan_history" ("scanned_at")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_event_id"
      ON "qr_scan_history" ("event_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_qr_scan_history_registration_id"
      ON "qr_scan_history" ("registration_id")
    `);

    await queryRunner.query(`
      INSERT INTO "qr_scan_history" (
        "registration_id",
        "event_id",
        "pass_id",
        "attendee_name",
        "email",
        "phone",
        "event_name_snapshot",
        "pass_name_snapshot",
        "selected_date",
        "slot_start_time_snapshot",
        "slot_end_time_snapshot",
        "quantity",
        "scan_number",
        "scan_result",
        "scanned_at"
      )
      SELECT
        r."id",
        r."event_id",
        r."pass_id",
        r."attendee_name",
        r."email",
        r."phone",
        COALESCE(NULLIF(r."eventNameSnapshot", 'Deleted event'), e."name", 'Deleted event'),
        COALESCE(NULLIF(r."passNameSnapshot", 'Deleted pass'), p."name", 'Deleted pass'),
        r."selected_date",
        r."slot_start_time_snapshot",
        r."slot_end_time_snapshot",
        r."quantity",
        gs.scan_no,
        CASE WHEN gs.scan_no = 1 THEN 'allowed' ELSE 'repeated' END,
        COALESCE(r."updated_at", r."created_at", NOW())
      FROM "event_registrations" r
      LEFT JOIN "events" e ON e."id" = r."event_id"
      LEFT JOIN "event_passes" p ON p."id" = r."pass_id"
      CROSS JOIN LATERAL generate_series(1, GREATEST(r."scanCount", 0)) AS gs(scan_no)
      WHERE r."scanCount" > 0
        AND NOT EXISTS (
          SELECT 1 FROM "qr_scan_history" h WHERE h."registration_id" = r."id"
        )
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "qr_scan_history"`);
  }
}
