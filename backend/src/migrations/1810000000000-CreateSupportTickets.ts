import { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateSupportTickets1810000000000 implements MigrationInterface {
  name = 'CreateSupportTickets1810000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_tickets" (
        "id" SERIAL NOT NULL,
        "public_id" varchar(24) NULL,
        "requester_id" integer NOT NULL,
        "requester_role" varchar(24) NOT NULL,
        "parent_organizer_id" integer NULL,
        "category" varchar(32) NOT NULL DEFAULT 'bug',
        "priority" varchar(16) NOT NULL DEFAULT 'normal',
        "status" varchar(32) NOT NULL DEFAULT 'open',
        "subject" varchar(160) NOT NULL,
        "description" text NOT NULL,
        "related_event_id" integer NULL,
        "related_ref" varchar(64) NULL,
        "requested_permission" varchar(64) NULL,
        "unread_by_admin" boolean NOT NULL DEFAULT true,
        "unread_by_requester" boolean NOT NULL DEFAULT false,
        "unread_by_organizer" boolean NOT NULL DEFAULT false,
        "resolved_by_id" integer NULL,
        "resolved_at" TIMESTAMPTZ NULL,
        "closed_at" TIMESTAMPTZ NULL,
        "last_activity_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        "updated_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_support_tickets_id" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_support_tickets_public_id" UNIQUE ("public_id"),
        CONSTRAINT "FK_support_tickets_requester" FOREIGN KEY ("requester_id") REFERENCES "user"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_support_tickets_parent_organizer" FOREIGN KEY ("parent_organizer_id") REFERENCES "user"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_support_tickets_related_event" FOREIGN KEY ("related_event_id") REFERENCES "events"("id") ON DELETE SET NULL,
        CONSTRAINT "FK_support_tickets_resolved_by" FOREIGN KEY ("resolved_by_id") REFERENCES "user"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_tickets_requester_id"
      ON "support_tickets" ("requester_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_tickets_parent_organizer_id"
      ON "support_tickets" ("parent_organizer_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_tickets_status"
      ON "support_tickets" ("status")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_tickets_priority"
      ON "support_tickets" ("priority")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_tickets_last_activity_at"
      ON "support_tickets" ("last_activity_at")
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "support_ticket_messages" (
        "id" SERIAL NOT NULL,
        "ticket_id" integer NOT NULL,
        "sender_id" integer NULL,
        "sender_role" varchar(32) NOT NULL DEFAULT 'organizer',
        "sender_name" varchar(160) NULL,
        "sender_email" varchar(200) NULL,
        "body" text NOT NULL,
        "attachment_url" varchar(1000) NULL,
        "is_internal" boolean NOT NULL DEFAULT false,
        "is_system_event" boolean NOT NULL DEFAULT false,
        "created_at" TIMESTAMP NOT NULL DEFAULT now(),
        CONSTRAINT "PK_support_ticket_messages_id" PRIMARY KEY ("id"),
        CONSTRAINT "FK_support_ticket_messages_ticket" FOREIGN KEY ("ticket_id") REFERENCES "support_tickets"("id") ON DELETE CASCADE,
        CONSTRAINT "FK_support_ticket_messages_sender" FOREIGN KEY ("sender_id") REFERENCES "user"("id") ON DELETE SET NULL
      )
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_ticket_messages_ticket_id"
      ON "support_ticket_messages" ("ticket_id")
    `);

    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_support_ticket_messages_created_at"
      ON "support_ticket_messages" ("created_at")
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_ticket_messages_created_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_ticket_messages_ticket_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "support_ticket_messages"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_tickets_last_activity_at"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_tickets_priority"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_tickets_status"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_tickets_parent_organizer_id"`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_support_tickets_requester_id"`);
    await queryRunner.query(`DROP TABLE IF EXISTS "support_tickets"`);
  }
}
