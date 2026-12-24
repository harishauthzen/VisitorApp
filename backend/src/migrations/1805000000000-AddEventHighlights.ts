import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEventHighlights1805000000000 implements MigrationInterface {
  name = 'AddEventHighlights1805000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
        ADD COLUMN IF NOT EXISTS "highlights_enabled" boolean NOT NULL DEFAULT false
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "event_highlights" (
        "id" SERIAL NOT NULL,
        "public_id" varchar(32) NULL,
        "event_id" integer NOT NULL,
        "category" varchar(32) NOT NULL DEFAULT 'sponsor',
        "name" varchar(120) NOT NULL,
        "role_title" varchar(120) NULL,
        "description" text NULL,
        "image_url" varchar(500) NULL,
        "sort_order" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_event_highlights_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_event_highlights_public_id" UNIQUE ("public_id"),
        CONSTRAINT "FK_event_highlights_event" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_event_highlights_event_sort"
      ON "event_highlights" ("event_id", "sort_order")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_event_highlights_event_sort"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "event_highlights"`);
    await queryRunner.query(`
      ALTER TABLE "events"
        DROP COLUMN IF EXISTS "highlights_enabled"
    `);
  }
}
