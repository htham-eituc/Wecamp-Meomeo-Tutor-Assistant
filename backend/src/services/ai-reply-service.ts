import sanitize from 'sanitize-html';
import { documentText, parseDocument, validateReply, type ReplyOptions } from '@wecamp/messaging';
import { prisma } from '../config/prisma.js';
import { createChatService } from './chat-service.js';
import { ServiceError } from './service-error.js';
import { configuredReplyProvider, type EducationalContext, type ReplyProvider } from './ai-reply-provider.js';
import { createOcrService, type OcrService, type OcrOutcome } from './ocr-service.js';

export type ProcessingEvent = { event: 'ai_reply_processing'; mode: 'text_only' | 'multimodal_only' | 'ocr_enhanced' | 'multimodal_fallback'; ocrDurationMs: number; cacheHits: number; fallbacks: number };

const uuid = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;
export function validateReplyOptions(input: unknown): ReplyOptions {
  const b = input as ReplyOptions | null;
  if (!b || typeof b.conversationId !== 'string' || typeof b.messageId !== 'string' || !uuid.test(b.conversationId) || !uuid.test(b.messageId) || !['hint', 'solution', 'explanation'].includes(b.strategy) || !['brief', 'standard', 'detailed'].includes(b.detail) || typeof b.instructions !== 'string' || b.instructions.length > 1500 || Object.keys(b).some(k => !['conversationId', 'messageId', 'strategy', 'detail', 'instructions'].includes(k))) {
    throw new ServiceError(400, 'INVALID_AI_REQUEST', 'Choose a message, strategy and detail level. Instructions must be at most 1500 characters.');
  }
  return { conversationId: b.conversationId, messageId: b.messageId, strategy: b.strategy, detail: b.detail, instructions: b.instructions.trim() };
}

export function createReplyLimiter(now = Date.now) {
  const entries = new Map<string, { start: number; count: number; active: boolean }>();
  let active = 0;
  return (user: string) => {
    const at = now();
    for (const [key, value] of entries) if (!value.active && at - value.start >= 60000) entries.delete(key);
    const entry = entries.get(user) ?? { start: at, count: 0, active: false };
    if (entry.active || entry.count >= 5 || active >= 8 || entries.size >= 5000 && !entries.has(user)) throw new ServiceError(429, 'AI_RATE_LIMIT', 'AI reply limit reached. Wait a minute and try again.');
    entry.count++; entry.active = true; active++; entries.set(user, entry);
    return () => { entry.active = false; active--; };
  };
}

export function imageMime(bytes: Uint8Array): string | null {
  const b = Buffer.from(bytes);
  return b.subarray(0, 3).equals(Buffer.from([255,216,255])) ? 'image/jpeg'
    : b.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png'
    : b.toString('ascii',0,4) === 'RIFF' && b.toString('ascii',8,12) === 'WEBP' ? 'image/webp' : null;
}

const deny = () => { throw new ServiceError(403, 'AI_ACCESS', 'AI replies require tutor access to a student message in this conversation.'); };
const include = { sender: { select: { role: true } }, attachments: { where: { status: 'ATTACHED' as const, deletedAt: null }, take: 1 } };

// Bound every stage, including reads/providers that cannot cancel their underlying work.
function withinSignal<T>(operation: PromiseLike<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true });
    Promise.resolve(operation).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}

export function contextText(body: string): string {
  const doc = parseDocument(body);
  if (doc) return documentText(doc);
  return body.startsWith('meomeo-rich-v1:') ? sanitize(body.slice(15).replace(/<\/(p|li)>/g, '\n'), { allowedTags: [], allowedAttributes: {} }) : body;
}

export function replyTimeoutMs(value = process.env.AI_REPLY_TIMEOUT_MS): number {
  if (value === undefined || value === '') return 120000;
  const milliseconds = Number(value);
  if (!Number.isInteger(milliseconds) || milliseconds < 1000 || milliseconds > 180000) {
    throw new ServiceError(503, 'AI_CONFIG', 'AI reply timeout must be between 1000 and 180000 milliseconds.');
  }
  return milliseconds;
}

export function createAiReplyService({ db = prisma, member = createChatService(db).member, provider = configuredReplyProvider,
  download, limit = createReplyLimiter(), timeoutMs, ocr = createOcrService(), log = (event: ProcessingEvent) => console.info(JSON.stringify(event)) }: {
  db?: typeof prisma; member?: (user: string, conversation: string) => Promise<unknown>;
  provider?: () => ReplyProvider; download: (path: string, signal: AbortSignal) => Promise<Uint8Array>;
  limit?: (user: string) => () => void; timeoutMs?: number;
  ocr?: OcrService; log?: (event: ProcessingEvent) => void;
}) {
  return async (userId: string, input: unknown, externalSignal?: AbortSignal) => {
    const options = validateReplyOptions(input);
    const controller = new AbortController();
    const signal = externalSignal ? AbortSignal.any([externalSignal, controller.signal]) : controller.signal;
    const timer = setTimeout(() => controller.abort(), timeoutMs ?? replyTimeoutMs());
    let release: (() => void) | undefined;
    try {
      signal.throwIfAborted();
      const profile = await withinSignal(db.appUser.findUnique({ where: { id: userId }, select: { role: true } }), signal);
      if (profile?.role !== 'TUTOR') return deny();
      await withinSignal(member(userId, options.conversationId), signal);
      release = limit(userId);
      const model = provider();
      const selected = await withinSignal(db.message.findFirst({ where: { id: options.messageId, conversationId: options.conversationId }, include }), signal);
      if (!selected || selected.sender.role !== 'STUDENT') return deny();
      const selectedText = contextText(selected.body ?? '');
      if (selectedText.length > 12000) throw new ServiceError(400, 'AI_CONTEXT_LIMIT', 'Select a shorter question (up to 12000 characters).');
      if (!selectedText.trim() && !selected.attachments.length) throw new ServiceError(400, 'AI_EMPTY', 'The selected message has no question or image.');
      const history = await withinSignal(db.message.findMany({ where: { conversationId: options.conversationId, OR: [{ sentAt: { lt: selected.sentAt } }, { sentAt: selected.sentAt, id: { lt: selected.id } }] }, orderBy: [{ sentAt: 'desc' }, { id: 'desc' }], take: 10, include }), signal);
      const context: EducationalContext = { selectedMessageId: selected.id, messages: [] };
      let remaining = 24000, images = 0, imageBytes = 0;
      // Text-only selected questions never call OCR, even if history contains images.
      const useOcr = ocr.enabled && selected.attachments.length > 0;
      let ocrRemaining = 12000, enriched = 0, ocrDurationMs = 0, cacheHits = 0, fallbacks = 0;
      // Start with selected content so it can never be dropped by the history budget.
      for (const message of [selected, ...history]) {
        const text = contextText(message.body ?? '');
        if (text.length > remaining) continue;
        remaining -= text.length;
        const item: EducationalContext['messages'][number] = { id: message.id, role: message.sender.role === 'TUTOR' ? 'teacher' : 'student', text, images: [] };
        for (const attachment of message.attachments) {
          if (images >= 3) break;
          if (attachment.conversationId !== options.conversationId || attachment.messageId !== message.id || attachment.sizeBytes > 5 * 1024 * 1024 || attachment.sizeBytes <= 0 || !['image/jpeg', 'image/png', 'image/webp'].includes(attachment.contentType)) throw new ServiceError(400, 'AI_ATTACHMENT', 'A question image is invalid or too large.');
          if (imageBytes + Number(attachment.sizeBytes) > 10 * 1024 * 1024) continue;
          signal.throwIfAborted();
          const bytes = await withinSignal(download(attachment.storagePath, signal), signal);
          if (bytes.length !== Number(attachment.sizeBytes) || imageMime(bytes) !== attachment.contentType) throw new ServiceError(400, 'AI_ATTACHMENT', 'A question image is invalid or unavailable.');
          const image: EducationalContext['messages'][number]['images'][number] = { mimeType: attachment.contentType, data: Buffer.from(bytes).toString('base64'), source: 'original' };
          if (useOcr) {
            let extraction: OcrOutcome;
            const ocrStarted = Date.now();
            try { extraction = await withinSignal(ocr.extract(bytes, attachment.contentType, `${userId}:${options.conversationId}:${attachment.id}`, signal), signal); }
            catch { extraction = { cacheHit: false, durationMs: Date.now() - ocrStarted, fallbackReason: 'unexpected_failure' }; }
            signal.throwIfAborted();
            ocrDurationMs += extraction.durationMs;
            if (extraction.cacheHit) cacheHits++;
            if (extraction.result) {
              const data = { source: 'paddleocr-vl' as const, model: extraction.result.model, blocks: extraction.result.blocks, markdown: extraction.result.markdown, latex: extraction.result.latex };
              const length = JSON.stringify(data).length;
              if (length <= ocrRemaining) { image.ocr = data; ocrRemaining -= length; enriched++; }
              else fallbacks++;
            } else fallbacks++;
          }
          item.images.push(image);
          images++;
          imageBytes += bytes.length;
        }
        context.messages.push(item);
      }
      context.messages = [...context.messages.slice(1).reverse(), context.messages[0]];
      signal.throwIfAborted();
      log({ event: 'ai_reply_processing', mode: enriched ? 'ocr_enhanced' : fallbacks ? 'multimodal_fallback' : images ? 'multimodal_only' : 'text_only', ocrDurationMs, cacheHits, fallbacks });
      const reply = validateReply(await withinSignal(model.generate(context, options, signal), signal));
      signal.throwIfAborted();
      // Do not return student context or generated content after access has been revoked.
      await withinSignal(member(userId, options.conversationId), signal);
      return reply;
    } catch (e) {
      if (externalSignal?.aborted) throw new ServiceError(499, 'AI_CANCELLED', 'AI generation was cancelled. Your draft is unchanged.');
      if (signal.aborted) throw new ServiceError(504, 'AI_TIMEOUT', 'AI generation took too long. Try again with Brief detail or a smaller question. Your draft is unchanged.');
      if (e instanceof ServiceError) throw e;
      throw new ServiceError(502, 'AI_FAILED', 'AI could not generate a valid reply. Try again. Your draft is unchanged.');
    } finally { clearTimeout(timer); release?.(); }
  };
}
