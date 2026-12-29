import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddSupportMessageReplyTo1811000000000 implements MigrationInterface {
  name = 'AddSupportMessageReplyTo1811000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "support_ticket_messages"
      ADD COLUMN IF NOT EXISTS "reply_to_message_id" integer NULL
    `);

    await queryRunner.query(`
      DO $$
      BEGIN
        IF NOT EXISTS (
          SELECT 1
          FROM pg_constraint
          WHERE conname = 'FK_support_ticket_messages_reply_to'
        ) THEN
          ALTER TABLE "support_ticket_messages"
          ADD CONSTRAINT "FK_support_ticket_messages_reply_to"
          FOREIGN KEY ("reply_to_message_id")
          REFERENCES "support_ticket_messages"("id")
          ON DELETE SET NULL;
        END IF;
      END $$;
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_ticket_messages_reply_to"
      ON "support_ticket_messages" ("reply_to_message_id")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_ticket_messages_reply_to"`);
    await queryRunner.query(`
      ALTER TABLE "support_ticket_messages"
      DROP CONSTRAINT IF EXISTS "FK_support_ticket_messages_reply_to"
    `);
    await queryRunner.query(`
      ALTER TABLE "support_ticket_messages"
      DROP COLUMN IF EXISTS "reply_to_message_id"
    `);
  }
}
