import { useStore } from "zustand";
import { appearanceStore } from "../stores/appearance-store";

export function useSidebarCollapse() {
  const collapsed = useStore(appearanceStore, state => state.sidebarCollapsed);
  const toggle = useStore(appearanceStore, state => state.toggleSidebar);
  return { collapsed, toggle };
}
