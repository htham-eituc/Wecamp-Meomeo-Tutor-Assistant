import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import express from 'express';

// A cold-start liveness probe must work even with an unreachable database.
process.env.DATABASE_URL = 'postgresql://test:test@127.0.0.1:1/unreachable';
process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_PUBLISHABLE_KEY = 'test';
process.env.PORT = '4000';
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.RENDER_GIT_COMMIT = 'a'.repeat(40);
const { healthRouter } = await import('../routes/health-routes.js');

test('process liveness responds without connecting to the database and exposes the deployed revision', async () => {
  const app = express();
  app.use(healthRouter);
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const response = await fetch(`http://127.0.0.1:${address.port}/health/live`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { status: 'alive', revision: 'a'.repeat(40) });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});
