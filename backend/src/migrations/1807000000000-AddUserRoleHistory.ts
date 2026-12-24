import { MigrationInterface, QueryRunner } from 'typeorm';

export class AddUserRoleHistory1807000000000 implements MigrationInterface {
  name = 'AddUserRoleHistory1807000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
      ADD COLUMN IF NOT EXISTS "role_history" jsonb NULL
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "user"
      DROP COLUMN IF EXISTS "role_history"
    `);
  }
}
