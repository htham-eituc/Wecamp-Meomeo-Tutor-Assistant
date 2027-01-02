import { useStore } from "zustand";
import { appearanceStore } from "../stores/appearance-store";

export function useTheme() {
  const theme = useStore(appearanceStore, state => state.themeChoice ?? "light");
  const toggleTheme = useStore(appearanceStore, state => state.toggleTheme);
  return { theme, toggleTheme };
}
