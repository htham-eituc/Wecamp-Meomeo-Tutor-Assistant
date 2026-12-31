import { createContext } from "react";
import { fetchClasses, type ClassItem } from "../../services/class-service";

type Snapshot = { items?: ClassItem[]; error?: string };

// Owned by the tutor layout. Navigation keeps the list, signing out discards it.
export function createClassList() {
  let snapshot: Snapshot = {};
  let pending: Promise<void> | undefined;
  const listeners = new Set<() => void>();

  function publish(next: Snapshot) {
    snapshot = next;
    listeners.forEach(listener => listener());
  }

  function refresh() {
    if (pending) return pending;
    const before = snapshot;
    pending = fetchClasses().then(items => {
      // A save may have finished while this request was in flight.
      if (snapshot === before) publish({ items });
    }).catch(error => {
      if (snapshot === before) publish({ ...snapshot, error: error instanceof Error ? error.message : "Failed to load classes." });
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return {
    refresh,
    preload() {
      if (!snapshot.items) void refresh();
    },
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    save(item: ClassItem) {
      const current = snapshot.items ?? [];
      const previous = current.find(cls => cls.id === item.id);
      // Single-class responses omit the enrollment count.
      const saved = previous ? { ...item, enrollmentCount: previous.enrollmentCount } : item;
      publish({ items: [saved, ...current.filter(cls => cls.id !== item.id)] });
      if (pending) void pending.then(refresh);
    },
  };
}

export const ClassListContext = createContext<ReturnType<typeof createClassList> | null>(null);
