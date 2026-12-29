import { useState } from 'react';

const KEY = 'meodesk.sidebar.collapsed';
export function useSidebarCollapse() {
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(KEY) === 'true'; } catch { return false; }
  });
  const toggle = () => setCollapsed(previous => {
    const next = !previous;
    try { localStorage.setItem(KEY, String(next)); } catch { /* Works without browser storage. */ }
    return next;
  });
  return { collapsed, toggle };
}
