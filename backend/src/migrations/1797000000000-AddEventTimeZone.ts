import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEventTimeZone1797000000000 implements MigrationInterface {
  name = 'AddEventTimeZone1797000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
      ADD COLUMN IF NOT EXISTS "time_zone" varchar(100)
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
      DROP COLUMN IF EXISTS "time_zone"
    `);
  }
}
