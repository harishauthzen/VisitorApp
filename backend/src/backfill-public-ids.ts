import fs from 'node:fs';
import path from 'node:path';
import { DataSource } from 'typeorm';
import {
  generatePublicId,
  PUBLIC_ID_PREFIXES,
  type PublicIdPrefix,
} from './common/public-id.util.js';

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

async function run() {
  const cwd = process.cwd();
  loadEnvFile(path.resolve(cwd, '../.env.local'));
  loadEnvFile(path.resolve(cwd, '.env'));

  const databaseUrl = process.env.DATABASE_URL;
  const dataSource = new DataSource({
    type: 'postgres',
    ...(databaseUrl
      ? { url: databaseUrl }
      : {
          host: process.env.DB_HOST,
          port: process.env.DB_PORT ? Number(process.env.DB_PORT) : 5432,
          username: process.env.DB_USERNAME,
          password: process.env.DB_PASSWORD,
          database: process.env.DB_DATABASE,
        }),
  });

  await dataSource.initialize();

  try {
    const targets: Array<{ table: string; prefix: PublicIdPrefix; index: string }> = [
      { table: 'user', prefix: PUBLIC_ID_PREFIXES.user, index: 'idx_user_public_id' },
      { table: 'events', prefix: PUBLIC_ID_PREFIXES.event, index: 'idx_events_public_id' },
      { table: 'event_passes', prefix: PUBLIC_ID_PREFIXES.pass, index: 'idx_event_passes_public_id' },
      {
        table: 'event_registrations',
        prefix: PUBLIC_ID_PREFIXES.registration,
        index: 'idx_event_registrations_public_id',
      },
      {
        table: 'qr_scan_history',
        prefix: PUBLIC_ID_PREFIXES.scan,
        index: 'idx_qr_scan_history_public_id',
      },
    ];

    for (const target of targets) {
      const existsRows = (await dataSource.query(
        `SELECT to_regclass($1) AS regclass`,
        [`public."${target.table}"`],
      )) as Array<{ regclass: string | null }>;
      if (!existsRows[0]?.regclass) {
        console.log(`[skip] table "${target.table}" does not exist yet`);
        continue;
      }

      await dataSource.query(
        `ALTER TABLE "${target.table}" ADD COLUMN IF NOT EXISTS "public_id" varchar(32)`,
      );

      const existingRows = (await dataSource.query(
        `SELECT public_id FROM "${target.table}" WHERE public_id IS NOT NULL`,
      )) as Array<{ public_id: string }>;
      const used = new Set(existingRows.map((row) => row.public_id));

      const missingRows = (await dataSource.query(
        `SELECT id FROM "${target.table}" WHERE public_id IS NULL ORDER BY id ASC`,
      )) as Array<{ id: number }>;

      for (const row of missingRows) {
        let candidate = generatePublicId(target.prefix);
        while (used.has(candidate)) {
          candidate = generatePublicId(target.prefix);
        }
        used.add(candidate);
        await dataSource.query(
          `UPDATE "${target.table}" SET public_id = $1 WHERE id = $2 AND public_id IS NULL`,
          [candidate, row.id],
        );
      }

      await dataSource.query(
        `CREATE UNIQUE INDEX IF NOT EXISTS "${target.index}" ON "${target.table}" ("public_id") WHERE "public_id" IS NOT NULL`,
      );

      const totalRows = (await dataSource.query(
        `SELECT COUNT(*)::text AS count FROM "${target.table}"`,
      )) as Array<{ count: string }>;
      console.log(
        `[ok] ${target.table}: backfilled ${missingRows.length} row(s), ${totalRows[0]?.count ?? 0} total`,
      );
    }

    const scanTableExists = (await dataSource.query(
      `SELECT to_regclass('public."qr_scan_history"') AS regclass`,
    )) as Array<{ regclass: string | null }>;
    if (scanTableExists[0]?.regclass) {
      await dataSource.query(
        `ALTER TABLE "qr_scan_history" ADD COLUMN IF NOT EXISTS "registration_public_id_snapshot" varchar(32)`,
      );
      await dataSource.query(
        `UPDATE "qr_scan_history" s
         SET registration_public_id_snapshot = r.public_id
         FROM "event_registrations" r
         WHERE s.registration_id = r.id
           AND s.registration_public_id_snapshot IS NULL
           AND r.public_id IS NOT NULL`,
      );
      const snapshotCountRows = (await dataSource.query(
        `SELECT COUNT(*)::text AS count FROM "qr_scan_history" WHERE registration_public_id_snapshot IS NOT NULL`,
      )) as Array<{ count: string }>;
      console.log(
        `[ok] qr_scan_history.registration_public_id_snapshot: ${snapshotCountRows[0]?.count ?? 0} populated`,
      );
    }
  } finally {
    await dataSource.destroy();
  }
}

run().catch((error) => {
  console.error('Public ID backfill failed:', error);
  process.exit(1);
});
