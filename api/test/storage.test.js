import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FileStorage,
  MemoryStorage,
  PostgresStorage,
  SupabaseStorage,
  createStorageFromEnv,
} from '../src/lib/storage/index.js';

test('createStorageFromEnv prefers memory storage in test mode by default', () => {
  const originalEnv = { ...process.env };

  try {
    process.env.NODE_ENV = 'test';
    delete process.env.STORAGE_BACKEND;
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_PRIVATE_URL;
    delete process.env.POSTGRES_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const storage = createStorageFromEnv();
    assert.ok(storage instanceof MemoryStorage);
  } finally {
    process.env = originalEnv;
  }
});

test('createStorageFromEnv prefers postgres when Railway-style database env is present', async () => {
  const originalEnv = { ...process.env };

  try {
    process.env.NODE_ENV = 'development';
    delete process.env.STORAGE_BACKEND;
    process.env.DATABASE_URL = 'postgresql://wishlist:secret@localhost:5432/wishlist_agent';

    const storage = createStorageFromEnv();
    assert.ok(storage instanceof PostgresStorage);
    await storage.close();
  } finally {
    process.env = originalEnv;
  }
});

test('createStorageFromEnv keeps supabase available as an explicit opt-in backend', () => {
  const originalEnv = { ...process.env };

  try {
    process.env.NODE_ENV = 'development';
    process.env.STORAGE_BACKEND = 'supabase';
    process.env.SUPABASE_URL = 'https://example.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role-key';

    const storage = createStorageFromEnv();
    assert.ok(storage instanceof SupabaseStorage);
  } finally {
    process.env = originalEnv;
  }
});

test('createStorageFromEnv falls back to file storage outside test mode with no hosted database env', () => {
  const originalEnv = { ...process.env };

  try {
    process.env.NODE_ENV = 'development';
    delete process.env.STORAGE_BACKEND;
    delete process.env.DATABASE_URL;
    delete process.env.DATABASE_PRIVATE_URL;
    delete process.env.POSTGRES_URL;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const storage = createStorageFromEnv();
    assert.ok(storage instanceof FileStorage);
  } finally {
    process.env = originalEnv;
  }
});
