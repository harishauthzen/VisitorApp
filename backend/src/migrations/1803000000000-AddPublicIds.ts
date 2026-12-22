import { MigrationInterface, QueryRunner } from 'typeorm';
import { generatePublicId, PUBLIC_ID_PREFIXES, type PublicIdPrefix } from '../common/public-id.util.js';

export class AddPublicIds1803000000000 implements MigrationInterface {
  name = 'AddPublicIds1803000000000';

  private async backfillTable(
    queryRunner: QueryRunner,
    table: string,
    prefix: PublicIdPrefix,
  ) {
    const rows: Array<{ id: number }> = await queryRunner.query(
      `SELECT id FROM "${table}" WHERE public_id IS NULL ORDER BY id ASC`,
    );
    const used = new Set<string>();
    const existing: Array<{ public_id: string }> = await queryRunner.query(
      `SELECT public_id FROM "${table}" WHERE public_id IS NOT NULL`,
    );
    for (const row of existing) {
      used.add(row.public_id);
    }

    for (const row of rows) {
      let code = generatePublicId(prefix);
      while (used.has(code)) {
        code = generatePublicId(prefix);
      }
      used.add(code);
      await queryRunner.query(
        `UPDATE "${table}" SET public_id = $1 WHERE id = $2`,
        [code, row.id],
      );
    }
  }

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "user" ADD COLUMN IF NOT EXISTS "public_id" varchar(32) NULL`);
    await queryRunner.query(`ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "public_id" varchar(32) NULL`);
    await queryRunner.query(`ALTER TABLE "event_passes" ADD COLUMN IF NOT EXISTS "public_id" varchar(32) NULL`);
    await queryRunner.query(`ALTER TABLE "event_registrations" ADD COLUMN IF NOT EXISTS "public_id" varchar(32) NULL`);
    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
        ADD COLUMN IF NOT EXISTS "public_id" varchar(32) NULL,
        ADD COLUMN IF NOT EXISTS "registration_public_id_snapshot" varchar(32) NULL
    `);

    await this.backfillTable(queryRunner, 'user', PUBLIC_ID_PREFIXES.user);
    await this.backfillTable(queryRunner, 'events', PUBLIC_ID_PREFIXES.event);
    await this.backfillTable(queryRunner, 'event_passes', PUBLIC_ID_PREFIXES.pass);
    await this.backfillTable(queryRunner, 'event_registrations', PUBLIC_ID_PREFIXES.registration);
    await this.backfillTable(queryRunner, 'qr_scan_history', PUBLIC_ID_PREFIXES.scan);

    await queryRunner.query(`
      UPDATE "qr_scan_history" AS s
      SET registration_public_id_snapshot = r.public_id
      FROM "event_registrations" AS r
      WHERE s.registration_id = r.id
        AND s.registration_public_id_snapshot IS NULL
    `);

    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_public_id" ON "user" ("public_id") WHERE "public_id" IS NOT NULL`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "idx_events_public_id" ON "events" ("public_id") WHERE "public_id" IS NOT NULL`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "idx_event_passes_public_id" ON "event_passes" ("public_id") WHERE "public_id" IS NOT NULL`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "idx_event_registrations_public_id" ON "event_registrations" ("public_id") WHERE "public_id" IS NOT NULL`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS "idx_qr_scan_history_public_id" ON "qr_scan_history" ("public_id") WHERE "public_id" IS NOT NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_qr_scan_history_public_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_event_registrations_public_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_event_passes_public_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_events_public_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_public_id"`);

    await queryRunner.query(`
      ALTER TABLE "qr_scan_history"
        DROP COLUMN IF EXISTS "registration_public_id_snapshot",
        DROP COLUMN IF EXISTS "public_id"
    `);
    await queryRunner.query(`ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "public_id"`);
    await queryRunner.query(`ALTER TABLE "event_passes" DROP COLUMN IF EXISTS "public_id"`);
    await queryRunner.query(`ALTER TABLE "events" DROP COLUMN IF EXISTS "public_id"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN IF EXISTS "public_id"`);
  }
}
