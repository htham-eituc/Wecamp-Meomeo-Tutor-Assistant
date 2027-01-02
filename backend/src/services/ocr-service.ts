import { createHash } from 'node:crypto';

export type OcrBlock = { type: 'text' | 'formula' | 'table' | 'figure'; content: string; latex: string | null; bbox: number[] | null };
export type OcrResult = { schema_version: 1; status: 'success'; model: string; blocks: OcrBlock[]; markdown: string; latex: string[]; duration_ms: number; rss_bytes: number };
export type OcrEvent = { event: 'ocr_processing'; mode: 'ocr_enhanced' | 'multimodal_fallback'; durationMs: number; cacheHit: boolean; reason?: string };
export type OcrOutcome = { result?: OcrResult; cacheHit: boolean; durationMs: number; fallbackReason?: string };
type Config = { enabled: boolean; url: string; timeoutMs: number; token: string; namespace: string };

export function ocrConfig(environment = process.env): Config {
  // Do not even validate or require OCR configuration when disabled.
  if (environment.OCR_ENABLED !== 'true') return { enabled: false, url: '', timeoutMs: 0, token: '', namespace: '' };
  const url = new URL(environment.OCR_SERVICE_URL ?? 'http://127.0.0.1:8001');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new Error('Invalid internal OCR service URL');
  const timeoutMs = Number(environment.OCR_TIMEOUT_MS ?? '15000');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000) throw new Error('OCR_TIMEOUT_MS must be between 100 and 60000');
  return { enabled: true, url: url.href.replace(/\/$/, ''), timeoutMs, token: environment.OCR_SERVICE_TOKEN ?? '', namespace: environment.OCR_CACHE_NAMESPACE ?? 'paddleocr-vl-0.9b-text-pad-v2' };
}

export function validateOcrResult(value: unknown): OcrResult {
  const r = value as OcrResult;
  if (!r || r.schema_version !== 1 || r.status !== 'success' || typeof r.model !== 'string' || r.model.length > 120 || !Array.isArray(r.blocks) || !r.blocks.length || r.blocks.length > 100 || typeof r.markdown !== 'string' || r.markdown.length > 48000 || !Array.isArray(r.latex) || r.latex.length > 100 || !r.latex.every(x => typeof x === 'string' && x.length <= 8000) || !Number.isFinite(r.duration_ms) || r.duration_ms < 0 || !Number.isFinite(r.rss_bytes) || r.rss_bytes < 0) throw new Error('Invalid OCR response');
  let length = 0;
  const blocks = r.blocks.map(b => {
    if (!b || !['text', 'formula', 'table', 'figure'].includes(b.type) || typeof b.content !== 'string' || !b.content.trim() || b.content.length > 8000 || b.latex !== null && (typeof b.latex !== 'string' || b.latex.length > 8000) || b.bbox !== null && (!Array.isArray(b.bbox) || b.bbox.length !== 4 || !b.bbox.every(Number.isFinite))) throw new Error('Invalid OCR block');
    length += b.content.length;
    return { type: b.type, content: b.content, latex: b.latex, bbox: b.bbox };
  });
  if (length > 32000) throw new Error('OCR content is too long');
  return { schema_version: 1, status: 'success', model: r.model, blocks, markdown: r.markdown, latex: r.latex, duration_ms: r.duration_ms, rss_bytes: r.rss_bytes };
}

async function responseJson(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) throw new Error('Empty OCR response');
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 256000) throw new Error('OCR response too large');
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export function createOcrService({ environment = process.env, request = fetch, now = Date.now, log = (event: OcrEvent) => console.info(JSON.stringify(event)) }: {
  environment?: NodeJS.ProcessEnv; request?: typeof fetch; now?: () => number; log?: (event: OcrEvent) => void;
} = {}) {
  const cache = new Map<string, { expires: number; result: OcrResult }>();
  const pending = new Map<string, Promise<OcrOutcome>>();
  return {
    enabled: environment.OCR_ENABLED === 'true',
    async extract(bytes: Uint8Array, mimeType: string, scope: string, signal: AbortSignal): Promise<OcrOutcome> {
      if (environment.OCR_ENABLED !== 'true') return { cacheHit: false, durationMs: 0 };
      const started = now();
      let config: Config;
      try { config = ocrConfig(environment); }
      catch { log({ event: 'ocr_processing', mode: 'multimodal_fallback', durationMs: 0, cacheHit: false, reason: 'configuration' }); return { cacheHit: false, durationMs: 0, fallbackReason: 'configuration' }; }
      const key = createHash('sha256').update(config.namespace).update('\0').update(scope).update('\0').update(bytes).digest('hex');
      for (const [id, entry] of cache) if (entry.expires <= now()) cache.delete(id);
      const hit = cache.get(key);
      if (hit) { log({ event: 'ocr_processing', mode: 'ocr_enhanced', durationMs: 0, cacheHit: true }); return { result: structuredClone(hit.result), durationMs: 0, cacheHit: true }; }
      if (pending.has(key)) return pending.get(key)!;
      const run = async (): Promise<OcrOutcome> => {
        const timeout = new AbortController();
        const timer = setTimeout(() => timeout.abort(), config.timeoutMs);
        const combined = AbortSignal.any([signal, timeout.signal]);
        try {
          combined.throwIfAborted();
          const form = new FormData();
          form.append('file', new Blob([Uint8Array.from(bytes)], { type: mimeType }), 'question-image');
          const operation = async () => {
            const response = await request(config.url + '/ocr/extract', { method: 'POST', body: form, signal: combined, redirect: 'error', headers: config.token ? { Authorization: `Bearer ${config.token}` } : {} });
            if (!response.ok) { await response.body?.cancel(); throw new Error('OCR service unavailable'); }
            return validateOcrResult(await responseJson(response));
          };
          // Bound non-cooperative fetch mocks/adapters as well as real network calls.
          const result = await new Promise<OcrResult>((resolve, reject) => {
            const abort = () => reject(new Error('OCR cancelled'));
            combined.addEventListener('abort', abort, { once: true });
            operation().then(resolve, reject).finally(() => combined.removeEventListener('abort', abort));
          });
          cache.set(key, { expires: now() + 3600000, result: structuredClone(result) });
          if (cache.size > 128) cache.delete(cache.keys().next().value!);
          const durationMs = now() - started;
          log({ event: 'ocr_processing', mode: 'ocr_enhanced', durationMs, cacheHit: false });
          return { result, durationMs, cacheHit: false };
        } catch {
          const durationMs = now() - started;
          const reason = signal.aborted ? 'cancelled' : timeout.signal.aborted ? 'timeout' : 'unavailable_or_invalid';
          log({ event: 'ocr_processing', mode: 'multimodal_fallback', durationMs, cacheHit: false, reason });
          return { durationMs, cacheHit: false, fallbackReason: reason };
        } finally { clearTimeout(timer); }
      };
      const job = run().finally(() => pending.delete(key));
      pending.set(key, job);
      return job;
    },
  };
}

export type OcrService = ReturnType<typeof createOcrService>;
