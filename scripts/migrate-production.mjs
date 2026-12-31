import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function validateMigrationEnvironment(environment) {
  if (environment.NODE_ENV !== 'production') throw new Error('Production migration command requires NODE_ENV=production.');
  let url;
  try { url = new URL(environment.DATABASE_MIGRATION_URL); }
  catch { throw new Error('Set a dedicated DATABASE_MIGRATION_URL before production migrations.'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.password) {
    throw new Error('DATABASE_MIGRATION_URL must be a PostgreSQL connection string with credentials.');
  }
  if (url.port === '6543' || url.searchParams.get('pgbouncer') === 'true') {
    throw new Error('Use a direct or session-pooler migration connection, never transaction pooling.');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    validateMigrationEnvironment(process.env);
    // Runs from the backend workspace; Prisma's locking serializes migrations.
    const result = spawnSync(process.execPath, ['../node_modules/prisma/build/index.js', 'migrate', 'deploy', '--config', 'prisma.config.ts'], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
