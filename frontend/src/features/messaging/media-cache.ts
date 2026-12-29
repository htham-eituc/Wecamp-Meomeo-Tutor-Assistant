import type { MessagingService } from './messaging-service';
import type { MediaItem } from './types';

type Entry<T> = { expires: number; value?: T; pending: Promise<T> };
type Cache = { media: Map<string, Entry<MediaItem[]>>; urls: Map<string, Entry<string>> };
// Scope private media to the signed-in user's service, never to a global attachment ID.
const caches = new WeakMap<MessagingService, Cache>();
function cache(service: MessagingService) {
  let result = caches.get(service);
  if (!result) { result = { media: new Map(), urls: new Map() }; caches.set(service, result); }
  return result;
}
function peek<T>(entries: Map<string, Entry<T>>, key: string): T | undefined {
  const entry = entries.get(key);
  return entry && entry.expires > Date.now() ? entry.value : undefined;
}
function load<T>(entries: Map<string, Entry<T>>, key: string, ttl: number, fetch: () => Promise<T>, force: boolean) {
  const previous = entries.get(key);
  if (!force && previous && previous.expires > Date.now()) return previous.pending;
  const entry: Entry<T> = { expires: Date.now() + ttl, pending: Promise.resolve().then(fetch) };
  entry.pending = entry.pending.then(value => { entry.value = value; return value; }, error => {
    if (entries.get(key) === entry) entries.delete(key);
    throw error;
  });
  entries.set(key, entry);
  if (entries.size > 300) entries.delete(entries.keys().next().value!);
  return entry.pending;
}
const mediaKey = (id: string, version: string | null) => JSON.stringify([id, version]);
export const cachedMedia = (service: MessagingService, id: string, version: string | null) => peek(cache(service).media, mediaKey(id, version));
export const loadMedia = (service: MessagingService, id: string, version: string | null, force = false) =>
  load(cache(service).media, mediaKey(id, version), 60000, () => service.listMediaForConversation(id), force);
export const cachedImageUrl = (service: MessagingService, id: string) => peek(cache(service).urls, id);
// Signed URLs last 300 seconds on the server; refresh before they expire.
export const loadImageUrl = (service: MessagingService, id: string, force = false) =>
  load(cache(service).urls, id, 240000, () => service.getAttachmentUrl(id), force);
export const invalidateImageUrl = (service: MessagingService, id: string) => { cache(service).urls.delete(id); };
