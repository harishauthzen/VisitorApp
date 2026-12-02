import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddOptionalTimeSlotsAndPricing1795000000000
  implements MigrationInterface
{
  name = 'AddOptionalTimeSlotsAndPricing1795000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD "time_slots_enabled" boolean NOT NULL DEFAULT false,
      ADD "dynamic_pricing_enabled" boolean NOT NULL DEFAULT false
    `);

    await queryRunner.query(`
      CREATE TABLE "event_time_slots" (
        "id" SERIAL NOT NULL,
        "event_id" integer NOT NULL,
        "slot_date" date NOT NULL,
        "start_time" time NOT NULL,
        "end_time" time NOT NULL,
        "capacity" integer NOT NULL,
        "booked_slots" integer NOT NULL DEFAULT 0,
        "is_active" boolean NOT NULL DEFAULT true,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_event_time_slots_id" PRIMARY KEY ("id"),
        CONSTRAINT "CHK_event_time_slots_capacity" CHECK ("capacity" > 0),
        CONSTRAINT "CHK_event_time_slots_booked" CHECK ("booked_slots" >= 0 AND "booked_slots" <= "capacity"),
        CONSTRAINT "FK_event_time_slots_event" FOREIGN KEY ("event_id")
          REFERENCES "events"("id") ON DELETE CASCADE
      )
    `);
    await queryRunner.query(`
      CREATE INDEX "IDX_event_time_slots_event_date"
      ON "event_time_slots" ("event_id", "slot_date")
    `);

    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      ADD "hold_expires_at" TIMESTAMP WITH TIME ZONE,
      ADD "time_slot_id" integer,
      ADD "slot_start_time_snapshot" time,
      ADD "slot_end_time_snapshot" time,
      ADD "base_price_snapshot" numeric(10,2),
      ADD "price_increase_percent_snapshot" integer,
      ADD CONSTRAINT "FK_event_registrations_time_slot" FOREIGN KEY ("time_slot_id")
        REFERENCES "event_time_slots"("id") ON DELETE SET NULL
    `);

    await queryRunner.query(`
      UPDATE "event_registrations"
      SET "hold_expires_at" = now() + interval '15 minutes'
      WHERE "status" = 'pending'
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "event_registrations"
      DROP CONSTRAINT "FK_event_registrations_time_slot",
      DROP COLUMN "hold_expires_at",
      DROP COLUMN "time_slot_id",
      DROP COLUMN "slot_start_time_snapshot",
      DROP COLUMN "slot_end_time_snapshot",
      DROP COLUMN "base_price_snapshot",
      DROP COLUMN "price_increase_percent_snapshot"
    `);
    await queryRunner.query(`DROP INDEX "IDX_event_time_slots_event_date"`);
    await queryRunner.query(`DROP TABLE "event_time_slots"`);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN "time_slots_enabled",
      DROP COLUMN "dynamic_pricing_enabled"
    `);
  }
}
