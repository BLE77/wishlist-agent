import { fileURLToPath } from 'node:url';

import { DEFAULT_STORAGE_PATH, DEMO_USER_ID, createDefaultSnapshot } from './defaults.js';
import { FileStorage } from './file-storage.js';
import { MemoryStorage } from './memory-storage.js';
import { PostgresStorage } from './postgres-storage.js';
import { SupabaseStorage } from './supabase-storage.js';

export function createStorageFromEnv() {
  const connectionString = process.env.DATABASE_URL || process.env.DATABASE_PRIVATE_URL || process.env.POSTGRES_URL;
  const backend = process.env.STORAGE_BACKEND
    || (process.env.NODE_ENV === 'test'
      ? 'memory'
      : (connectionString ? 'postgres' : 'file'));

  if (backend === 'postgres') {
    if (!connectionString) {
      throw new Error('Postgres storage requires DATABASE_URL, DATABASE_PRIVATE_URL, or POSTGRES_URL');
    }

    return new PostgresStorage({
      connectionString,
      defaultUserId: DEMO_USER_ID,
    });
  }

  if (backend === 'supabase') {
    return new SupabaseStorage({
      url: process.env.SUPABASE_URL,
      serviceRoleKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      defaultUserId: DEMO_USER_ID,
    });
  }

  if (backend === 'memory') {
    return new MemoryStorage({
      snapshot: createDefaultSnapshot(DEMO_USER_ID),
      defaultUserId: DEMO_USER_ID,
    });
  }

  return new FileStorage({
    filePath: process.env.LOCAL_STORAGE_PATH || fileURLToPath(DEFAULT_STORAGE_PATH),
    snapshot: createDefaultSnapshot(DEMO_USER_ID),
    defaultUserId: DEMO_USER_ID,
  });
}

export {
  DEMO_USER_ID,
  FileStorage,
  MemoryStorage,
  PostgresStorage,
  SupabaseStorage,
};
