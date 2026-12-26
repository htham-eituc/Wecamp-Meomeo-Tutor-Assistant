import { Icon } from "../ui/icon";
import { Menu } from "../ui/menu";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { authedRequest } from "../../services/authed";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

type Notice = { id: string; title: string; body: string; resourcePath: string | null; createdAt: string; readAt: string | null };
type Page = { items: Notice[]; unreadCount: number; nextCursor: string | null };

export function Notifications() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Notice[]>([]);
  const [count, setCount] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  const mutation = useRef(false);
  const failedRead = useRef<{ item?: Notice; action: "read" | "unread" | "delete" } | null>(null);
  const refresh = useCallback(async (before?: string) => {
    if (request.current || mutation.current || document.hidden || !navigator.onLine) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    try {
      const data = await authedRequest<Page>(`/api/notifications${before ? `?before=${encodeURIComponent(before)}` : ""}`, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setItems(previous => before ? [...previous, ...data.items.filter(item => !previous.some(existing => existing.id === item.id))] : data.items);
      setCount(data.unreadCount); setCursor(data.nextCursor); setError("");
    } catch {
      if (!controller.signal.aborted) setError("Could not load notifications. Please retry.");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);
  useEffect(() => {
    const initial = window.setTimeout(() => { void refresh(); }, 0);
    const timer = window.setInterval(() => { void refresh(); }, 45_000);
    const resume = () => { if (!document.hidden && navigator.onLine) void refresh(); };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearTimeout(initial); clearInterval(timer); request.current?.abort(); request.current = null;
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [refresh]);
  async function mark(item?: Notice, action: "read" | "unread" | "delete" = "read") {
    if (mutation.current) return;
    mutation.current = true;
    request.current?.abort(); request.current = null;
    setBusy(true);
    try {
      const path = item ? `/api/notifications/${encodeURIComponent(item.id)}${action === "delete" ? "" : `/${action}`}` : "/api/notifications/read-all";
      await authedRequest(path, { method: action === "delete" ? "DELETE" : "PATCH" });
      const now = new Date().toISOString();
      setItems(previous => action === "delete" && item ? previous.filter(row => row.id !== item.id) : previous.map(row => !item || row.id === item.id ? { ...row, readAt: action === "unread" ? null : row.readAt ?? now } : row));
      setCount(previous => !item ? 0 : Math.max(0, previous + (action === "unread" ? Number(!!item.readAt) : -Number(!item.readAt))));
      failedRead.current = null; setError("");
    } catch { failedRead.current = { item, action }; setError("Could not update notification. Please retry."); }
    finally { mutation.current = false; setBusy(false); }
  }
  function select(item: Notice) {
    void mark(item);
    const target = item.resourcePath;
    if (target && /^\/(tutor|student)\//.test(target) && !target.includes("\\")) {
      setOpen(false); navigate(target);
    } else setError("This record is no longer available.");
  }
  return <>
    <button type="button" className="pw-btn pw-btn--ghost pw-btn--md pw-btn--icon notification-bell" aria-label={`Notifications${count ? `, ${count} unread` : ""}`} aria-haspopup="dialog" aria-expanded={open}
      onClick={() => { setOpen(true); void refresh(); }}><Icon name="bell" size={20} />{count > 0 && <span className="notification-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span>}</button>
    <Dialog className="notifications-panel" open={open} title="Notifications" size="sm" onClose={() => setOpen(false)} footer={
      <Button variant="ghost" disabled={!count || busy} onClick={() => { void mark(); }}>Mark all as read</Button>
    }>
      {busy && <p role="status">Loading notifications...</p>}
      {error && <div role="alert">{error} <Button variant="ghost" onClick={() => { if (failedRead.current) void mark(failedRead.current.item, failedRead.current.action); else void refresh(); }}>Retry</Button></div>}
      {!busy && !error && !items.length && <p>No notifications yet.</p>}
      <ul className="notification-list">{items.map(item => <li key={item.id} className="notification-card" data-unread={!item.readAt}>
        <button className="notification-item" data-unread={!item.readAt} onClick={() => select(item)}>
          <strong>{!item.readAt && <span className="notification-dot" role="img" aria-label="Unread" />}{item.title}</strong>
          <span>{item.body}</span>
        </button>
        <div className="notification-meta">
          <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
          <Menu label={`Notification actions: ${item.title}`} items={[
            { label: item.readAt ? "Mark as unread" : "Mark as read", disabled: busy, onSelect: () => { void mark(item, item.readAt ? "unread" : "read"); } },
            { label: "Delete", icon: "trash", tone: "danger", disabled: busy, onSelect: () => { void mark(item, "delete"); } },
          ]} />
        </div>
      </li>)}</ul>
      {cursor && <Button variant="ghost" disabled={busy} onClick={() => { void refresh(cursor); }}>Load older notifications</Button>}
    </Dialog>
  </>;
}
