import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateQuotaRequests1808000000000 implements MigrationInterface {
  name = 'CreateQuotaRequests1808000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "quota_requests" (
        "id" SERIAL NOT NULL,
        "public_id" varchar(24) NULL,
        "organizer_id" integer NOT NULL,
        "current_limit" integer NULL,
        "requested_limit" integer NOT NULL,
        "approved_limit" integer NULL,
        "reason" text NOT NULL,
        "status" varchar(24) NOT NULL DEFAULT 'pending',
        "reviewed_by_admin_id" integer NULL,
        "review_note" text NULL,
        "reviewed_at" TIMESTAMPTZ NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_quota_requests_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_quota_requests_public_id" UNIQUE ("public_id"),
        CONSTRAINT "FK_quota_requests_organizer" FOREIGN KEY ("organizer_id") REFERENCES "user"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_quota_requests_reviewer" FOREIGN KEY ("reviewed_by_admin_id") REFERENCES "user"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_quota_requests_organizer_id"
      ON "quota_requests" ("organizer_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_quota_requests_status"
      ON "quota_requests" ("status")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_quota_requests_created_at"
      ON "quota_requests" ("created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_quota_requests_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_quota_requests_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_quota_requests_organizer_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "quota_requests"`);
  }
}
