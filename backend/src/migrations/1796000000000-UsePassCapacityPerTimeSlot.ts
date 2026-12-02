import { MigrationInterface, QueryRunner } from 'typeorm';

export class UsePassCapacityPerTimeSlot1796000000000
  implements MigrationInterface
{
  name = 'UsePassCapacityPerTimeSlot1796000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "event_time_slots"
      DROP CONSTRAINT IF EXISTS "CHK_event_time_slots_booked",
      DROP CONSTRAINT IF EXISTS "CHK_event_time_slots_capacity",
      DROP COLUMN IF EXISTS "capacity"
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "IDX_event_registrations_slot_pass_status"
      ON "event_registrations" ("time_slot_id", "pass_id", "status")
      WHERE "time_slot_id" IS NOT NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP INDEX IF EXISTS "IDX_event_registrations_slot_pass_status"
    `);
    await queryRunner.query(`
      ALTER TABLE "event_time_slots"
      ADD COLUMN IF NOT EXISTS "capacity" integer NOT NULL DEFAULT 1
    `);
    await queryRunner.query(`
      UPDATE "event_time_slots"
      SET "capacity" = GREATEST(1, "booked_slots")
    `);
    await queryRunner.query(`
      ALTER TABLE "event_time_slots"
      ADD CONSTRAINT "CHK_event_time_slots_capacity" CHECK ("capacity" > 0),
      ADD CONSTRAINT "CHK_event_time_slots_booked"
        CHECK ("booked_slots" >= 0 AND "booked_slots" <= "capacity")
    `);
  }
}
