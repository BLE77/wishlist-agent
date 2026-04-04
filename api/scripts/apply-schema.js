const isProduction = process.env.NODE_ENV === 'production' || Boolean(process.env.RAILWAY_ENVIRONMENT);

if (!isProduction) {
  await import('dotenv/config');
}

import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import pg from 'pg';

const { Client } = pg;

const connectionString = process.env.DATABASE_URL || process.env.DATABASE_PRIVATE_URL || process.env.POSTGRES_URL;

if (!connectionString) {
  console.error('DATABASE_URL, DATABASE_PRIVATE_URL, or POSTGRES_URL is required to apply the schema.');
  process.exit(1);
}

const here = dirname(fileURLToPath(import.meta.url));
const schemaPath = resolve(here, '../supabase/schema.sql');

function sslConfigFromEnv() {
  if (process.env.POSTGRES_SSL === 'disable' || process.env.PGSSLMODE === 'disable') {
    return false;
  }

  if (process.env.POSTGRES_SSL === 'require' || process.env.PGSSLMODE === 'require' || process.env.RAILWAY_ENVIRONMENT) {
    return { rejectUnauthorized: false };
  }

  return undefined;
}

const client = new Client({
  connectionString,
  ssl: sslConfigFromEnv(),
});

try {
  const schemaSql = await readFile(schemaPath, 'utf8');
  await client.connect();
  await client.query(schemaSql);
  console.log(`Applied schema from ${schemaPath}`);
} catch (error) {
  console.error(error.message || error);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
