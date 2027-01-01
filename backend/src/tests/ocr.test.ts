import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOcrService, ocrConfig, validateOcrResult, type OcrEvent } from '../services/ocr-service.js';

const prediction = { schema_version: 1, status: 'success', model: 'PaddleOCR-VL-0.9B', blocks: [{ type: 'formula', content: '\\frac{7}{8}', latex: '\\frac{7}{8}', bbox: [0, 0, 20, 20] }], markdown: '$$\\frac{7}{8}$$', latex: ['\\frac{7}{8}'], duration_ms: 12, rss_bytes: 1000 };
const bytes = new Uint8Array([137, 80, 78, 71]);
const environment = { OCR_ENABLED: 'true', OCR_SERVICE_URL: 'http://ocr:8001', OCR_SERVICE_TOKEN: 'internal-token', OCR_TIMEOUT_MS: '100' };
const signal = () => new AbortController().signal;

test('OCR defaults off, ignores OCR configuration and makes no network requests', async () => {
  for (const env of [{}, { OCR_ENABLED: 'false', OCR_SERVICE_URL: 'invalid' }]) {
    assert.equal(ocrConfig(env).enabled, false);
    const service = createOcrService({ environment: env, request: (async () => { assert.fail('OCR must be bypassed'); }) as typeof fetch });
    assert.deepEqual(await service.extract(bytes, 'image/png', 'scope', signal()), { cacheHit: false, durationMs: 0 });
  }
});

test('OCR sends multipart image bytes and only the internal token, validates and caches success', async () => {
  let calls = 0, now = 0;
  const events: OcrEvent[] = [];
  const service = createOcrService({ environment, now: () => now, log: event => events.push(event), request: (async (url, init) => {
    calls++; assert.equal(url, 'http://ocr:8001/ocr/extract'); assert.equal(init?.redirect, 'error');
    assert.deepEqual(init?.headers, { Authorization: 'Bearer internal-token' });
    const file = (init?.body as FormData).get('file') as File;
    assert.equal(file.type, 'image/png'); assert.deepEqual(new Uint8Array(await file.arrayBuffer()), bytes);
    return Response.json(prediction);
  }) as typeof fetch });
  const first = await service.extract(bytes, 'image/png', 'user:attachment', signal());
  assert.equal(first.result?.blocks[0].latex, '\\frac{7}{8}');
  first.result!.blocks[0].content = 'teacher edit must not alter cached OCR';
  const hit = await service.extract(bytes, 'image/png', 'user:attachment', signal());
  assert.equal(hit.cacheHit, true); assert.equal(hit.result?.blocks[0].content, prediction.blocks[0].content); assert.equal(calls, 1);
  await service.extract(new Uint8Array([1, 2]), 'image/png', 'user:attachment', signal());
  await service.extract(bytes, 'image/png', 'other-user:attachment', signal());
  assert.equal(calls, 3);
  now = 3600001; await service.extract(bytes, 'image/png', 'user:attachment', signal());
  assert.equal(calls, 4);
  assert.ok(!JSON.stringify(events).includes('frac')); assert.ok(!JSON.stringify(events).includes('internal-token')); assert.ok(!JSON.stringify(events).includes('attachment'));
});

test('OCR deduplicates concurrent identical requests', async () => {
  let calls = 0;
  const service = createOcrService({ environment, log: () => {}, request: (async () => { calls++; return Response.json(prediction); }) as typeof fetch });
  await Promise.all([service.extract(bytes, 'image/png', 'scope', signal()), service.extract(bytes, 'image/png', 'scope', signal())]);
  assert.equal(calls, 1);
});

test('OCR failures, empty output, invalid JSON, oversized output and timeout fall back without caching failures', async () => {
  for (const response of [() => new Response('', { status: 503 }), () => Response.json({ ...prediction, status: 'empty' }), () => new Response('{'), () => new Response('x'.repeat(256001)), () => Response.json({ ...prediction, blocks: [{ type: 'html', content: '<script />' }] })]) {
    let calls = 0;
    const service = createOcrService({ environment, log: () => {}, request: (async () => { calls++; return response(); }) as typeof fetch });
    for (let i = 0; i < 2; i++) {
      const result = await service.extract(bytes, 'image/png', 'scope', signal());
      assert.equal(result.result, undefined); assert.ok(result.fallbackReason);
    }
    assert.equal(calls, 2);
  }
  const slow = createOcrService({ environment, log: () => {}, request: (() => new Promise(() => {})) as typeof fetch });
  assert.equal((await slow.extract(bytes, 'image/png', 'scope', signal())).fallbackReason, 'timeout');
  const controller = new AbortController(); controller.abort();
  assert.equal((await slow.extract(bytes, 'image/png', 'scope', controller.signal)).fallbackReason, 'cancelled');
});

test('invalid enabled configuration falls back and output strips arbitrary provider fields', async () => {
  for (const env of [{ ...environment, OCR_SERVICE_URL: 'file:///secret' }, { ...environment, OCR_TIMEOUT_MS: 'Infinity' }]) {
    assert.throws(() => ocrConfig(env));
    const service = createOcrService({ environment: env, log: () => {}, request: (async () => { assert.fail(); }) as typeof fetch });
    assert.equal((await service.extract(bytes, 'image/png', 'scope', signal())).fallbackReason, 'configuration');
  }
  assert.deepEqual(validateOcrResult({ ...prediction, input_path: '/private/question.png' }), prediction);
});
