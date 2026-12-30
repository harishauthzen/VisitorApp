import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSessionHardeningAndInquiries1813000000000 implements MigrationInterface {
  name = 'AddSessionHardeningAndInquiries1813000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "token_version" integer NOT NULL DEFAULT 0
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "user_sessions" (
        "id" uuid NOT NULL DEFAULT gen_random_uuid(),
        "user_id" integer NOT NULL,
        "token_hash" varchar(128) NOT NULL,
        "token_version" integer NOT NULL DEFAULT 0,
        "user_agent" varchar(300) NULL,
        "ip_address" varchar(64) NULL,
        "expires_at" TIMESTAMPTZ NOT NULL,
        "last_used_at" TIMESTAMPTZ NULL,
        "revoked_at" TIMESTAMPTZ NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_user_sessions_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_user_sessions_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_user_sessions_user_active"
      ON "user_sessions" ("user_id", "revoked_at")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "contact_inquiries" (
        "id" SERIAL NOT NULL,
        "public_id" varchar(32) NOT NULL,
        "name" varchar(120) NOT NULL,
        "email" varchar(180) NOT NULL,
        "phone" varchar(32) NULL,
        "category" varchar(32) NOT NULL DEFAULT 'general',
        "subject" varchar(160) NOT NULL,
        "message" text NOT NULL,
        "reference_code" varchar(64) NULL,
        "status" varchar(24) NOT NULL DEFAULT 'open',
        "ip_address" varchar(64) NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_contact_inquiries_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_contact_inquiries_public_id" UNIQUE ("public_id")
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_contact_inquiries_status_created"
      ON "contact_inquiries" ("status", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_contact_inquiries_status_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "contact_inquiries"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_user_sessions_user_active"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "user_sessions"`);
    await queryRunner.query(`ALTER TABLE "user" DROP COLUMN IF EXISTS "token_version"`);
  }
}
