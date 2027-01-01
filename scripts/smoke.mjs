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

async function get(request, url, headers = {}) {
  return request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(10_000) });
}

export async function checkBackend(environment = process.env, request = fetch) {
  const base = origin(environment.BACKEND_URL);
  const client = origin(environment.FRONTEND_URL, true).origin;
  const health = await get(request, new URL('/health', base), { Origin: client });
  if (!health.ok) throw new Error(`Backend health returned HTTP ${health.status}.`);
  const state = await health.json();
  if (state.status !== 'ok' || state.database !== 'connected') throw new Error('Backend database readiness failed.');
  if (environment.EXPECTED_COMMIT && state.revision !== environment.EXPECTED_COMMIT) throw new Error('Backend is serving a different revision.');
  if (health.headers.get('access-control-allow-origin') !== client) throw new Error('Backend CORS does not match the frontend origin.');
  const anonymous = await get(request, new URL('/api/me', base));
  if (anonymous.status !== 401) throw new Error('Unauthenticated /api/me did not return 401.');
  await anonymous.body?.cancel();
}

export async function checkFrontend(environment = process.env, request = fetch) {
  const base = origin(environment.FRONTEND_URL, true);
  const headers = environment.VERCEL_AUTOMATION_BYPASS_SECRET && base.hostname.endsWith('.vercel.app')
    ? { 'x-vercel-protection-bypass': environment.VERCEL_AUTOMATION_BYPASS_SECRET } : {};
  let asset;
  for (const path of ['/', '/sign-in']) {
    const response = await get(request, new URL(path, base), headers);
    if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw new Error(`Frontend ${path} is not HTML with a successful status.`);
    const html = await response.text();
    if (!html.includes('<div id="root">') || !html.includes('<title>MeoDesk</title>')) throw new Error(`Frontend ${path} did not serve the application shell.`);
    const source = html.match(/<script\b[^>]*\bsrc="([^"]+)"/i)?.[1];
    if (!source) throw new Error('Frontend is missing its JavaScript entrypoint.');
    asset = new URL(source, base);
    if (asset.origin !== base.origin || !asset.pathname.startsWith('/assets/')) throw new Error('Unexpected frontend entrypoint URL.');
  }
  const response = await get(request, asset, headers);
  if (!response.ok || !/javascript/.test(response.headers.get('content-type') ?? '')) throw new Error('Frontend JavaScript asset is unavailable or served as HTML.');
  await response.body?.cancel();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv[2] === 'backend' ? checkBackend : process.argv[2] === 'frontend' ? checkFrontend : null;
  if (!check) { console.error('Usage: node scripts/smoke.mjs backend|frontend'); process.exitCode = 1; }
  else {
    for (let attempt = 1; attempt <= 12; attempt++) {
      try { await check(); console.log(`${process.argv[2]} smoke checks passed.`); break; }
      catch (error) {
        console.error(`Smoke attempt ${attempt}/12: ${error.message}`);
        if (attempt === 12) process.exitCode = 1;
        else await delay(5_000);
      }
    }
  }
}
