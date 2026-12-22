import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddEventImages1802000000000 implements MigrationInterface {
  name = 'AddEventImages1802000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
        ADD COLUMN IF NOT EXISTS "card_image_url" varchar(500) NULL,
        ADD COLUMN IF NOT EXISTS "banner_image_url" varchar(500) NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "events"
        DROP COLUMN IF EXISTS "banner_image_url",
        DROP COLUMN IF EXISTS "card_image_url"
    `);
  }
}
