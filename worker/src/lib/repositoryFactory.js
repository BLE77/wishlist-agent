import { MemoryWorkerRepository } from './memoryRepository.js';
import { PostgresWorkerRepository } from './postgresRepository.js';

function shouldUseDemoSeed(env = process.env) {
  if (env.WORKER_USE_DEMO_SEED === '1') return true;
  if (env.WORKER_USE_DEMO_SEED === '0') return false;
  return env.NODE_ENV !== 'production';
}

function resolveConnectionString(env = process.env) {
  return env.DATABASE_URL || env.DATABASE_PRIVATE_URL || env.POSTGRES_URL || null;
}

export function createWorkerRepositoryFromEnv({
  env = process.env,
  demoSeed = {},
  memoryFactory = (seed) => new MemoryWorkerRepository(seed),
  postgresFactory = (options) => new PostgresWorkerRepository(options),
} = {}) {
  const backend = (env.WORKER_STORAGE_BACKEND || '').toLowerCase();
  const connectionString = resolveConnectionString(env);
  const useDemoSeed = shouldUseDemoSeed(env);

  if (backend === 'memory') {
    return memoryFactory(useDemoSeed ? demoSeed : {});
  }

  if (backend === 'postgres' || connectionString) {
    return postgresFactory({
      connectionString,
      defaultUserId: env.DEMO_USER_ID || 'demo-user',
    });
  }

  return memoryFactory(useDemoSeed ? demoSeed : {});
}
