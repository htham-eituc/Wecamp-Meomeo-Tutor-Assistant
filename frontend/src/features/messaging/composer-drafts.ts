import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { DocumentNode } from "@wecamp/messaging";
import type { MessagingService } from "./messaging-service";
import type { AttachmentStatus, MessageAttachment } from "./types";

export type PhotoDraft = { token: number; file: File; status: AttachmentStatus; attachment: MessageAttachment | null; previewUrl: string };
type PhotoUpdate = PhotoDraft | null | ((photo: PhotoDraft | null) => PhotoDraft | null);
type ComposerDraftState = {
  doc: DocumentNode | undefined;
  photo: PhotoDraft | null;
  setDoc: (doc: DocumentNode) => void;
  setPhoto: (value: PhotoUpdate) => void;
  dispose: () => void;
};

function releasePreview(before: PhotoDraft | null, after: PhotoDraft | null) {
  if (before?.previewUrl && before.previewUrl !== after?.previewUrl) URL.revokeObjectURL(before.previewUrl);
}

/** Only unsent input and its temporary upload handle; no messages, media lists or API work. */
export function createComposerDraftStore() {
  let disposed = false;
  return createStore<ComposerDraftState>()((set, get) => ({
    doc: undefined,
    photo: null,
    setDoc: doc => { if (!disposed) set({ doc }); },
    setPhoto: value => {
      if (disposed) return;
      const before = get().photo;
      const photo = typeof value === "function" ? value(before) : value;
      if (before === photo) return;
      releasePreview(before, photo);
      set({ photo });
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      releasePreview(get().photo, null);
      set({ doc: undefined, photo: null });
    },
  }));
}

type DraftStore = ReturnType<typeof createComposerDraftStore>;
let stores = new WeakMap<MessagingService, Map<string, DraftStore>>();
const activeStores = new Set<DraftStore>();
const ephemeralOwners = new WeakMap<DraftStore, number>();
let token = 0;
export const nextDraftToken = () => ++token;

export function getComposerDraftStore(service: MessagingService, id: string) {
  let drafts = stores.get(service);
  if (!drafts) { drafts = new Map(); stores.set(service, drafts); }
  let draft = drafts.get(id);
  if (!draft) { draft = createComposerDraftStore(); drafts.set(id, draft); activeStores.add(draft); }
  return draft;
}

/** Dispose before publishing a new identity; late upload callbacks cannot restore old input. */
export function resetComposerDrafts() {
  activeStores.forEach(store => store.getState().dispose());
  activeStores.clear();
  stores = new WeakMap();
}

export function useComposerDraft(service: MessagingService, id?: string) {
  const store = useMemo(() => id ? getComposerDraftStore(service, id) : createComposerDraftStore(), [service, id]);
  useEffect(() => {
    if (id) return;
    activeStores.add(store);
    ephemeralOwners.set(store, (ephemeralOwners.get(store) ?? 0) + 1);
    return () => {
      ephemeralOwners.set(store, (ephemeralOwners.get(store) ?? 1) - 1);
      // StrictMode reattaches effects immediately. Only dispose a genuinely unmounted editor.
      queueMicrotask(() => {
        if (ephemeralOwners.get(store) === 0) { store.getState().dispose(); activeStores.delete(store); }
      });
    };
  }, [store, id]);
  const doc = useStore(store, state => state.doc);
  const photo = useStore(store, state => state.photo);
  const setDoc = useStore(store, state => state.setDoc);
  const setPhoto = useStore(store, state => state.setPhoto);
  return { doc, photo, setDoc, setPhoto };
}
