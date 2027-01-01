import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

function origin(value, frontend = false) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Smoke URLs must be HTTPS origins without credentials, paths or query strings.');
  }
  if (frontend && url.hostname !== 'meodesk.memeo.id.vn' && !url.hostname.endsWith('.vercel.app')) {
    throw new Error('Frontend smoke is restricted to the production domain and Vercel deployments.');
  }
  return url;
}

async function get(request, url, headers = {}, timeoutMs = 10_000, signal) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return request(url, { headers, redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
}

export async function checkBackend(environment = process.env, request = fetch, signal) {
  const base = origin(environment.BACKEND_URL);
  const client = origin(environment.FRONTEND_URL, true).origin;
  const health = await get(request, new URL('/health', base), { Origin: client }, 90_000, signal);
  if (!health.ok) throw new Error(`Backend health returned HTTP ${health.status}.`);
  const state = await health.json();
  if (state.status !== 'ok' || state.database !== 'connected') throw new Error('Backend database readiness failed.');
  if (environment.EXPECTED_COMMIT && state.revision !== environment.EXPECTED_COMMIT) throw new Error('Backend is serving a different revision.');
  if (health.headers.get('access-control-allow-origin') !== client) throw new Error('Backend CORS does not match the frontend origin.');
  const anonymous = await get(request, new URL('/api/me', base), {}, 10_000, signal);
  if (anonymous.status !== 401) throw new Error('Unauthenticated /api/me did not return 401.');
  await anonymous.body?.cancel();
}

export async function checkFrontend(environment = process.env, request = fetch, signal) {
  const base = origin(environment.FRONTEND_URL, true);
  const headers = environment.VERCEL_AUTOMATION_BYPASS_SECRET && base.hostname.endsWith('.vercel.app')
    ? { 'x-vercel-protection-bypass': environment.VERCEL_AUTOMATION_BYPASS_SECRET } : {};
  let asset;
  for (const path of ['/', '/sign-in']) {
    const response = await get(request, new URL(path, base), headers, 10_000, signal);
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error(`Frontend ${path} is not HTML with a successful status.`);
    const html = await response.text();
    if (!html.includes('<div id="root">') || !html.includes('<title>MeoDesk</title>')) throw new Error(`Frontend ${path} did not serve the application shell.`);
    const source = html.match(/<script\b[^>]*\bsrc="([^"]+)"/i)?.[1];
    if (!source) throw new Error('Frontend is missing its JavaScript entrypoint.');
    asset = new URL(source, base);
    if (asset.origin !== base.origin || !asset.pathname.startsWith('/assets/')) throw new Error('Unexpected frontend entrypoint URL.');
  }
  const response = await get(request, asset, headers, 10_000, signal);
  if (!response.ok || !/javascript/.test(response.headers.get('content-type') ?? '')) throw new Error('Frontend JavaScript asset is unavailable or served as HTML.');
  await response.body?.cancel();
}

export async function runSmoke(mode, environment = process.env, request = fetch, { wait = delay, now = Date.now, log = console.info } = {}) {
  const check = mode === 'backend' ? checkBackend : mode === 'frontend' ? checkFrontend : null;
  if (!check) throw new Error('Usage: node scripts/smoke.mjs backend|frontend');
  const budget = mode === 'backend' ? 300_000 : 60_000;
  const retryMs = mode === 'backend' ? 10_000 : 5_000;
  const deadline = now() + budget;
  const signal = AbortSignal.timeout(budget);
  let attempt = 0;
  while (now() < deadline && !signal.aborted) {
    attempt++;
    try {
      await check(environment, request, signal);
      signal.throwIfAborted();
      if (now() >= deadline) throw new Error('Smoke deadline exceeded.');
      log(`${mode} smoke checks passed.`);
      return;
    } catch (error) {
      log(`Smoke attempt ${attempt}: ${error.message}`);
      if (signal.aborted || now() >= deadline) break;
      await wait(Math.min(retryMs, deadline - now()), undefined, { signal }).catch(error => {
        if (!signal.aborted) throw error;
      });
    }
  }
  throw new Error(`${mode} smoke did not pass within ${budget / 1000} seconds.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSmoke(process.argv[2]).catch(error => { console.error(error.message); process.exitCode = 1; });
}
