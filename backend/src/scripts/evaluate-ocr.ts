/** Synthetic images only; a hard HTTP-request budget prevents accidental paid bulk runs. */
import 'dotenv/config';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createGeminiProvider, type EducationalContext } from '../services/ai-reply-provider.js';
import { createOcrService } from '../services/ocr-service.js';

const root = resolve(process.cwd(), '../services/ocr/evaluation');
const budget = Number(process.env.OCR_EVAL_MAX_REQUESTS ?? '0');
if (!Number.isInteger(budget) || budget < 0 || budget > 8) throw new Error('OCR_EVAL_MAX_REQUESTS must be 0 to 8.');
if (!budget || !process.env.GEMINI_API_KEY || !process.env.GEMINI_MODEL) {
  console.info(JSON.stringify({ status: 'skipped', reason: !budget ? 'No explicit Gemini HTTP request budget configured' : 'Gemini configuration is missing', requests: 0 }));
} else {
  let requests = 0;
  const provider = createGeminiProvider(process.env.GEMINI_API_KEY, process.env.GEMINI_MODEL, async (url, init) => {
    if (requests >= budget) throw new Error('Evaluation HTTP request budget exhausted');
    requests++;
    return fetch(url, init);
  });
  const manifest = JSON.parse(await readFile(resolve(root, 'generated/manifest.json'), 'utf8')) as { id: string; image: string; category: string; answer: string | null }[];
  const cases = manifest.filter(c => c.category === 'formula' && c.answer).slice(0, 2);
  const results: Record<string, unknown>[] = [];
  const ocr = createOcrService({ environment: { ...process.env, OCR_ENABLED: 'true', OCR_TIMEOUT_MS: '60000' }, log: () => {} });
  for (const sample of cases) {
    const bytes = await readFile(resolve(root, 'generated', sample.image));
    const extracted = await ocr.extract(bytes, 'image/png', 'synthetic-evaluation:' + sample.id, AbortSignal.timeout(65000));
    for (const mode of ['multimodal_only', 'ocr_enhanced'] as const) {
      const actualMode = mode === 'ocr_enhanced' && !extracted.result ? 'multimodal_fallback' : mode;
      const started = Date.now();
      try {
        const image: EducationalContext['messages'][number]['images'][number] = { mimeType: 'image/png', data: bytes.toString('base64'), source: 'original' };
        if (mode === 'ocr_enhanced' && extracted.result) image.ocr = { source: 'paddleocr-vl', model: extracted.result.model, blocks: extracted.result.blocks, markdown: extracted.result.markdown, latex: extracted.result.latex };
        const reply = await provider.generate({ selectedMessageId: sample.id, messages: [{ id: sample.id, role: 'student', text: 'Solve the exercise in this image and give the exact final answer.', images: [image] }] }, { conversationId: 'synthetic', messageId: sample.id, strategy: 'solution', detail: 'brief', instructions: '' }, AbortSignal.timeout(120000));
        const compact = (value: string) => value.replace(/\s|\$|\\left|\\right/g, '').replace(/\\dfrac/g, '\\frac');
        const answerMatch = reply.blocks.some(b => b.content.some(s => compact(s.value).includes(compact(sample.answer!))));
        results.push({ id: sample.id, requestedMode: mode, mode: actualMode, status: 'success', durationMs: Date.now() - started, ocrDurationMs: mode === 'ocr_enhanced' ? extracted.durationMs : 0, fallbackReason: actualMode === 'multimodal_fallback' ? extracted.fallbackReason : undefined, expectedAnswer: sample.answer, answerMatchProxy: answerMatch, reply });
      } catch (error) { results.push({ id: sample.id, requestedMode: mode, mode: actualMode, status: 'failed', durationMs: Date.now() - started, error: error instanceof Error ? error.message : 'Unknown error' }); }
    }
  }
  const report = { requests, budget, note: 'Same original synthetic image and question in both modes. Answer matching is lexical only and does not establish pedagogical or solution correctness.', results };
  await mkdir(resolve(root, 'runs'), { recursive: true });
  await writeFile(resolve(root, 'runs/gemini-comparison.json'), JSON.stringify(report, null, 2));
  console.info(JSON.stringify({ requests, budget, results: results.map(result => Object.fromEntries(Object.entries(result).filter(([key]) => key !== 'reply'))) }));
}
