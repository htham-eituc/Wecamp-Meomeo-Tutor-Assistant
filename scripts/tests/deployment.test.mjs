import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deployRender } from '../deploy-render.mjs';
import { validateMigrationEnvironment } from '../migrate-production.mjs';
import { checkBackend, checkFrontend, runSmoke } from '../smoke.mjs';

const commit = 'a'.repeat(40);
const deployment = { RENDER_API_KEY: 'test-secret', RENDER_SERVICE_ID: 'srv-test', DEPLOY_COMMIT: commit };
const backend = { BACKEND_URL: 'https://api.meodesk.memeo.id.vn', FRONTEND_URL: 'https://meodesk.memeo.id.vn', EXPECTED_COMMIT: commit };

test('Render deploy pins the tested commit and waits for that deployment to be live', async () => {
  const calls = [];
  const states = [{ id: 'dep-test' }, { status: 'build_in_progress' }, { status: 'live', commit: { id: commit } }];
  await deployRender(deployment, async (url, init) => {
    calls.push({ url, init });
    return Response.json(states.shift());
  }, async () => {});
  assert.deepEqual(JSON.parse(calls[0].init.body), { commitId: commit });
  assert.equal(calls[1].url, 'https://api.render.com/v1/services/srv-test/deploys/dep-test');
  assert.equal(calls.length, 3);
});

test('Render deployment failures and wrong revisions fail the job', async () => {
  for (const state of [{ status: 'pre_deploy_failed' }, { status: 'live', commit: { id: 'b'.repeat(40) } }]) {
    let first = true;
    await assert.rejects(deployRender(deployment, async () => {
      if (first) { first = false; return Response.json({ id: 'dep-test' }); }
      return Response.json(state);
    }, async () => {}));
  }
});

test('Render validation and HTTP errors do not retry a deployment POST or leak response bodies', async () => {
  await assert.rejects(deployRender({}), /Set RENDER_API_KEY/);
  let calls = 0;
  await assert.rejects(deployRender(deployment, async () => {
    calls++;
    return new Response('secret provider details', { status: 403 });
  }), /^Error: Render API returned HTTP 403\.$/);
  assert.equal(calls, 1);
});

test('production migrations require a dedicated non-transaction connection', () => {
  const environment = { NODE_ENV: 'production', DATABASE_MIGRATION_URL: 'postgresql://user:password@db.example:5432/postgres' };
  assert.doesNotThrow(() => validateMigrationEnvironment(environment));
  for (const value of [undefined, 'https://example.com', 'postgresql://user:password@db.example:6543/postgres', 'postgresql://user:password@db.example/postgres?pgbouncer=true']) {
    assert.throws(() => validateMigrationEnvironment({ ...environment, DATABASE_MIGRATION_URL: value }));
  }
  assert.throws(() => validateMigrationEnvironment({ ...environment, NODE_ENV: 'test' }));
});

test('backend smoke requires database readiness, matching revision, CORS and anonymous rejection', async () => {
  const request = async url => url.pathname === '/api/me' ? new Response('', { status: 401 })
    : Response.json({ status: 'ok', database: 'connected', revision: commit }, { headers: { 'access-control-allow-origin': backend.FRONTEND_URL } });
  await checkBackend(backend, request);
  await assert.rejects(checkBackend({ ...backend, EXPECTED_COMMIT: 'wrong' }, request), /different revision/);
  await assert.rejects(checkBackend(backend, async () => Response.json({ status: 'degraded', database: 'unavailable' })), /readiness/);
  await assert.rejects(checkBackend(backend, async () => Response.json({ status: 'ok', database: 'connected', revision: commit })), /CORS/);
  await assert.rejects(checkBackend(backend, async url => url.pathname === '/api/me' ? Response.json({}) : request(url)), /401/);
});

test('frontend smoke checks SPA deep links and rejects broken JavaScript and untrusted bypass targets', async () => {
  const environment = { FRONTEND_URL: 'https://meodesk-test.vercel.app', VERCEL_AUTOMATION_BYPASS_SECRET: 'test-only' };
  const html = '<title>MeoDesk</title><div id="root"></div><script type="module" src="/assets/app.js"></script>';
  const calls = [];
  await checkFrontend(environment, async (url, init) => {
    calls.push(url.pathname);
    assert.equal(init.headers['x-vercel-protection-bypass'], 'test-only');
    return new Response(url.pathname.startsWith('/assets/') ? 'export {}' : html, { headers: { 'content-type': url.pathname.startsWith('/assets/') ? 'application/javascript' : 'text/html' } });
  });
  assert.deepEqual(calls, ['/', '/sign-in', '/assets/app.js']);
  await assert.rejects(checkFrontend(environment, async () => new Response(html, { headers: { 'content-type': 'text/html' } })), /JavaScript/);
  await assert.rejects(checkFrontend({ ...environment, FRONTEND_URL: 'https://attacker.example' }), /restricted/);
  await assert.rejects(checkFrontend({ ...environment, FRONTEND_URL: 'https://user:password@site.vercel.app' }), /credentials/);
});

test('backend smoke tolerates a minute-long cold start and waits for the exact revision', async () => {
  let clock = 0, healthRequests = 0;
  const request = async (url, options) => {
    assert.equal(options.signal.aborted, false);
    if (url.pathname === '/api/me') return new Response('', { status: 401 });
    healthRequests++;
    if (healthRequests === 1) {
      clock += 60_000;
      return new Response('Render is starting', { status: 503 });
    }
    return Response.json({ status: 'ok', database: 'connected', revision: healthRequests === 2 ? 'old' : commit }, {
      headers: { 'access-control-allow-origin': backend.FRONTEND_URL },
    });
  };
  await runSmoke('backend', backend, request, { now: () => clock, wait: async ms => { clock += ms; }, log: () => {} });
  assert.equal(healthRequests, 3);
  assert.equal(clock, 80_000);
});

test('backend cold-start retries have a total five-minute budget and cannot hide a bad revision', async () => {
  let clock = 0;
  const request = async () => {
    clock += 90_000;
    return Response.json({ status: 'ok', database: 'connected', revision: 'old' }, { headers: { 'access-control-allow-origin': backend.FRONTEND_URL } });
  };
  await assert.rejects(runSmoke('backend', backend, request, {
    now: () => clock, wait: async ms => { clock += ms; }, log: () => {},
  }), /within 300 seconds/);
});
