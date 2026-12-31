import { useMemo, useSyncExternalStore } from 'react';
import type { DocumentNode } from '@wecamp/messaging';
import type { MessagingService } from './messaging-service';
import type { AttachmentStatus, MessageAttachment } from './types';

export type PhotoDraft = { token: number; file: File; status: AttachmentStatus; attachment: MessageAttachment | null; previewUrl: string };
type Snapshot = { doc: DocumentNode | undefined; photo: PhotoDraft | null };
function createStore() {
  let snapshot: Snapshot = { doc: undefined, photo: null };
  const listeners = new Set<() => void>();
  const update = (next: Snapshot) => {
    if (snapshot.photo?.previewUrl && snapshot.photo.previewUrl !== next.photo?.previewUrl) URL.revokeObjectURL(snapshot.photo.previewUrl);
    snapshot = next; listeners.forEach(fn => fn());
  };
  return {
    get: () => snapshot,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    setDoc: (doc: DocumentNode) => update({ ...snapshot, doc }),
    setPhoto: (value: PhotoDraft | null | ((photo: PhotoDraft | null) => PhotoDraft | null)) => update({ ...snapshot, photo: typeof value === 'function' ? value(snapshot.photo) : value }),
  };
}
const stores = new WeakMap<MessagingService, Map<string, ReturnType<typeof createStore>>>();
let token = 0;
export const nextDraftToken = () => ++token;
export function useComposerDraft(service: MessagingService, id?: string) {
  const store = useMemo(() => {
    if (!id) return createStore();
    let drafts = stores.get(service);
    if (!drafts) { drafts = new Map(); stores.set(service, drafts); }
    let draft = drafts.get(id);
    if (!draft) { draft = createStore(); drafts.set(id, draft); }
    return draft;
  }, [service, id]);
  const snapshot = useSyncExternalStore(store.subscribe, store.get);
  return { ...snapshot, setDoc: store.setDoc, setPhoto: store.setPhoto };
}
