import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEventBookingStateControls1800000000000 implements MigrationInterface {
  name = 'AddEventBookingStateControls1800000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "booking_start_date" timestamptz NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "booking_end_date" timestamptz NULL
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "booking_mode" varchar(20) NOT NULL DEFAULT 'auto'
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "is_published" boolean NOT NULL DEFAULT true
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "is_published"
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "booking_mode"
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "booking_end_date"
    `);
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "booking_start_date"
    `);
  }
}
