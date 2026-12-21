import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import type { Pool } from 'pg';
import { createPool } from './pool.js';
import { transactionFor } from './transaction.js';

// Resolve from project root so both source and compiled CLI use the same SQL files.
const defaultDirectory = resolve('src/db/migrations');

export async function migrate(pool: Pool, directory = defaultDirectory): Promise<void> {
  const names = (await readdir(directory)).filter((name) => /^\d+_[a-z0-9_-]+\.sql$/.test(name)).sort();
  await transactionFor(pool)(async (client) => {
    // Serialize migration runners; lock is released on commit/rollback.
    await client.query('SELECT pg_advisory_xact_lock(87421001)');
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now()
    )`);
    const applied = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
    const existing = new Set(applied.rows.map((row) => row.name));
    for (const name of names) {
      if (existing.has(name)) continue;
      await client.query(await readFile(resolve(directory, name), 'utf8'));
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
    }
  });
}

async function main(): Promise<void> {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = createPool(process.env.DATABASE_URL);
  try {
    await migrate(pool);
    console.log('Migrations applied successfully');
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error('Migration failed', error);
    process.exitCode = 1;
  });
}
