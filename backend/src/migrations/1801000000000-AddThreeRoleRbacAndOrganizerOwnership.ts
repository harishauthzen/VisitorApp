import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddThreeRoleRbacAndOrganizerOwnership1801000000000
  implements MigrationInterface
{
  name = 'AddThreeRoleRbacAndOrganizerOwnership1801000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "is_active" boolean NOT NULL DEFAULT true
    `);
    await queryRunner.query(`
      ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "permissions" jsonb NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "managed_by_admin_id" integer NULL
    `);

    await queryRunner.query(`
      UPDATE "user"
      SET "role" = 'super_admin'
      WHERE LOWER("role") = 'admin'
    `);

    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "organizer_id" integer NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'FK_events_organizer_id'
        ) THEN
          ALTER TABLE "events"
          ADD CONSTRAINT "FK_events_organizer_id"
          FOREIGN KEY ("organizer_id")
          REFERENCES "user"("id")
          ON DELETE SET NULL
          ON UPDATE NO ACTION;
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_events_organizer_id"
      ON "events" ("organizer_id")
    `);

    await queryRunner.query(`
      UPDATE "events"
      SET "organizer_id" = (
        SELECT "id"
        FROM "user"
        WHERE "role" = 'super_admin'
        ORDER BY "id" ASC
        LIMIT 1
      )
      WHERE "organizer_id" IS NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_events_organizer_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP CONSTRAINT IF EXISTS "FK_events_organizer_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "organizer_id"
    `);
    await queryRunner.query(`
      UPDATE "user"
      SET "role" = 'admin'
      WHERE "role" = 'super_admin'
    `);
    await queryRunner.query(`
      ALTER TABLE "user"
      DROP COLUMN IF EXISTS "managed_by_admin_id"
    `);
    await queryRunner.query(`
      ALTER TABLE "user"
      DROP COLUMN IF EXISTS "permissions"
    `);
    await queryRunner.query(`
      ALTER TABLE "user"
      DROP COLUMN IF EXISTS "is_active"
    `);
  }
}
