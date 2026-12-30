import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddRegistrationReminderColumns1814000000000 implements MigrationInterface {
  name = 'AddRegistrationReminderColumns1814000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      ADD COLUMN IF NOT EXISTS "reminder_24h_sent_at" TIMESTAMPTZ NULL
    `);

    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      ADD COLUMN IF NOT EXISTS "reminder_2h_sent_at" TIMESTAMPTZ NULL
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_event_registrations_reminders"
      ON "event_registrations" ("status", "reminder_24h_sent_at", "reminder_2h_sent_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_event_registrations_reminders"`);
    await queryRunner.query(`ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "reminder_2h_sent_at"`);
    await queryRunner.query(`ALTER TABLE "event_registrations" DROP COLUMN IF EXISTS "reminder_24h_sent_at"`);
  }
}
