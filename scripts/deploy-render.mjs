import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export async function deployRender(environment = process.env, request = fetch, wait = delay) {
  const { RENDER_API_KEY: token, RENDER_SERVICE_ID: service, DEPLOY_COMMIT: commit } = environment;
  if (!token || !/^srv-[a-z0-9]+$/.test(service ?? '') || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
    throw new Error('Set RENDER_API_KEY, RENDER_SERVICE_ID (srv-...) and a full DEPLOY_COMMIT SHA.');
  }
  const base = `https://api.render.com/v1/services/${service}/deploys`;
  const call = async (url, init = {}) => {
    const response = await request(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(30_000),
      redirect: 'error',
    });
    // Never print provider response bodies, which can include configuration.
    if (!response.ok) throw new Error(`Render API returned HTTP ${response.status}.`);
    return response.json();
  };
  // A POST is deliberately not retried: an ambiguous response must not start duplicates.
  const deployed = await call(base, { method: 'POST', body: JSON.stringify({ commitId: commit }) });
  if (!/^dep-[a-z0-9]+$/.test(deployed.id ?? '')) throw new Error('Render did not return a deployment ID.');
  console.log(`Started Render deployment ${deployed.id} for ${commit}.`);
  const deadline = Date.now() + 25 * 60_000;
  while (Date.now() < deadline) {
    const current = await call(`${base}/${deployed.id}`);
    if (current.status === 'live') {
      if (current.commit?.id !== commit) throw new Error('Render deployed a different commit.');
      console.log(`Render deployment ${deployed.id} is live.`);
      return deployed.id;
    }
    if (['build_failed', 'pre_deploy_failed', 'update_failed', 'canceled', 'deactivated'].includes(current.status)) {
      throw new Error(`Render deployment ended with status ${current.status}.`);
    }
    await wait(10_000);
  }
  throw new Error('Render deployment did not become live within 25 minutes. Inspect Render before retrying.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  deployRender().catch(error => { console.error(error.message); process.exitCode = 1; });
}
