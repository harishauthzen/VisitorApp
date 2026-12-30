import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateNotifications1812000000000 implements MigrationInterface {
  name = 'CreateNotifications1812000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "notifications" (
        "id" SERIAL NOT NULL,
        "user_id" integer NOT NULL,
        "type" varchar(64) NOT NULL,
        "category" varchar(24) NOT NULL DEFAULT 'system',
        "severity" varchar(16) NOT NULL DEFAULT 'info',
        "title" varchar(180) NOT NULL,
        "message" text NOT NULL,
        "action_url" varchar(300) NULL,
        "entity_ref" varchar(64) NULL,
        "actor_name" varchar(160) NULL,
        "is_read" boolean NOT NULL DEFAULT false,
        "read_at" TIMESTAMPTZ NULL,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_notifications_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_notifications_user" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notifications_user_read_created"
      ON "notifications" ("user_id", "is_read", "created_at" DESC)
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_notifications_user_created"
      ON "notifications" ("user_id", "created_at" DESC)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notifications_user_created"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_notifications_user_read_created"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "notifications"`);
  }
}
