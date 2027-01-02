import { createStore } from "zustand/vanilla";
import { persist, type PersistStorage } from "zustand/middleware";
import { applyTheme, type Theme } from "../lib/theme";

type Preferences = { themeChoice: Theme | null; sidebarCollapsed: boolean };
type AppearanceState = Preferences & {
  toggleTheme: () => void;
  toggleSidebar: () => void;
};
type PreferenceStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const THEME_KEY = "meodesk-theme-choice";
const SIDEBAR_KEY = "meodesk.sidebar.collapsed";
const browserStorage: PreferenceStorage = {
  getItem: key => localStorage.getItem(key),
  setItem: (key, value) => localStorage.setItem(key, value),
  removeItem: key => localStorage.removeItem(key),
};

/** Preserve the existing two string keys; persist only non-sensitive preferences. */
function preferenceStorage(storage: PreferenceStorage): PersistStorage<Preferences> {
  const read = (key: string) => { try { return storage.getItem(key); } catch { return null; } };
  const remove = (key: string) => { try { storage.removeItem(key); } catch { /* In-memory state still works. */ } };
  const write = (key: string, value: string) => { try { storage.setItem(key, value); } catch { /* In-memory state still works. */ } };
  return {
    getItem: () => {
      // Older builds saved the system theme here; it was never an explicit choice.
      remove("meodesk-theme");
      const choice = read(THEME_KEY);
      return { version: 0, state: {
        themeChoice: choice === "dark" || choice === "light" ? choice : null,
        sidebarCollapsed: read(SIDEBAR_KEY) === "true",
      } };
    },
    setItem: (_name, { state }) => {
      if (state.themeChoice === null) remove(THEME_KEY);
      else write(THEME_KEY, state.themeChoice);
      write(SIDEBAR_KEY, String(state.sidebarCollapsed));
    },
    removeItem: () => { remove(THEME_KEY); remove(SIDEBAR_KEY); },
  };
}

export function createAppearanceStore(storage: PreferenceStorage = browserStorage) {
  return createStore<AppearanceState>()(persist((set, get) => ({
    themeChoice: null,
    sidebarCollapsed: false,
    toggleTheme: () => {
      const next = get().themeChoice === "dark" ? "light" : "dark";
      set({ themeChoice: next });
      applyTheme(next);
    },
    toggleSidebar: () => set(state => ({ sidebarCollapsed: !state.sidebarCollapsed })),
  }), {
    name: "meodesk.appearance",
    storage: preferenceStorage(storage),
    partialize: ({ themeChoice, sidebarCollapsed }) => ({ themeChoice, sidebarCollapsed }),
    onRehydrateStorage: () => state => { if (state) applyTheme(state.themeChoice ?? "light"); },
  }));
}

// Browser/device preferences deliberately survive logout and role-layout changes.
export const appearanceStore = createAppearanceStore();
