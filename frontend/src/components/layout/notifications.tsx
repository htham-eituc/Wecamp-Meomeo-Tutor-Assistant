import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { useAccountId, useServerQuery, useServerAction } from "../../hooks/use-server-query";
import { queryKeys } from "../../lib/query-client";
import { Icon } from "../ui/icon";
import { formatDateTime } from "../../lib/date";
import { Menu } from "../ui/menu";
import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { authedRequest } from "../../services/authed";
import { Button } from "../ui/button";
import { Dialog } from "../ui/dialog";

type Notice = { id: string; title: string; body: string; resourcePath: string | null; createdAt: string; readAt: string | null };
type Page = { items: Notice[]; unreadCount: number; nextCursor: string | null };

export function Notifications() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const userId = useAccountId();
  const head = useServerQuery(["notifications", "head"], signal => authedRequest<Page>("/api/notifications", { signal }), { staleTime: 30_000, refetchInterval: 45_000, refetchOnWindowFocus: true });
  const olderKey = queryKeys.resource(userId, "notifications", "older", head.data?.nextCursor ?? null);
  const older = useInfiniteQuery({
    queryKey: olderKey, enabled: false, staleTime: 60_000,
    initialPageParam: head.data?.nextCursor ?? null,
    queryFn: ({ pageParam, signal }) => authedRequest<Page>(`/api/notifications?before=${encodeURIComponent(pageParam ?? "")}`, { signal }),
    getNextPageParam: (page: Page) => page.nextCursor,
  });
  const pages = [head.data, ...(older.data?.pages ?? [])].filter((page): page is Page => Boolean(page));
  const items = [...new Map(pages.flatMap(page => page.items).map(item => [item.id, item])).values()];
  const count = head.data?.unreadCount ?? 0;
  const cursor = pages.at(-1)?.nextCursor;
  const [mutationError, setError] = useState("");
  const error = mutationError || (head.isError || older.isError ? "Could not load notifications. Please retry." : "");
  const mutation = useRef(false);
  const [saving, setSaving] = useState(false);
  const busy = head.isFetching || older.isFetching || saving;
  const mutate = useServerAction([]);
  const failedRead = useRef<{ item?: Notice; action: "read" | "unread" | "delete" } | null>(null);
  async function refresh(before?: string) {
    if (before) await older.fetchNextPage();
    else await head.refetch();
  }
  async function mark(item?: Notice, action: "read" | "unread" | "delete" = "read") {
    if (mutation.current) return;
    mutation.current = true;
    await client.cancelQueries({ queryKey: queryKeys.resource(userId, "notifications") });
    setSaving(true);
    try {
      const path = item ? `/api/notifications/${encodeURIComponent(item.id)}${action === "delete" ? "" : `/${action}`}` : "/api/notifications/read-all";
      await mutate(() => authedRequest(path, { method: action === "delete" ? "DELETE" : "PATCH" }));
      const now = new Date().toISOString();
      const update = (page: Page): Page => ({
        ...page,
        items: action === "delete" && item ? page.items.filter(row => row.id !== item.id) : page.items.map(row => !item || row.id === item.id ? { ...row, readAt: action === "unread" ? null : row.readAt ?? now } : row),
        unreadCount: !item ? 0 : Math.max(0, page.unreadCount + (action === "unread" ? Number(!!item.readAt) : -Number(!item.readAt))),
      });
      head.setData(previous => previous && update(previous));
      client.setQueryData(olderKey, (previous: { pages: Page[]; pageParams: (string | null)[] } | undefined) => previous && ({ ...previous, pages: previous.pages.map(update) }));
      void client.invalidateQueries({ queryKey: queryKeys.resource(userId, "notifications", "head"), refetchType: "none" });
      failedRead.current = null; setError("");
    } catch { failedRead.current = { item, action }; setError("Could not update notification. Please retry."); }
    finally { mutation.current = false; setSaving(false); }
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
      {error && <div role="alert">{error} <Button variant="ghost" onClick={() => { if (failedRead.current) void mark(failedRead.current.item, failedRead.current.action); else void refresh(); }}>Retry</Button></div>}
      {!busy && !error && !items.length && <p>No notifications yet.</p>}
      <ul className="notification-list">{items.map(item => <li key={item.id} className="notification-card" data-unread={!item.readAt}>
        <button className="notification-item" data-unread={!item.readAt} onClick={() => select(item)}>
          <strong>{!item.readAt && <span className="notification-dot" role="img" aria-label="Unread" />}{item.title}</strong>
          <span>{item.body}</span>
        </button>
        <div className="notification-meta">
          <time dateTime={item.createdAt}>{formatDateTime(new Date(item.createdAt))}</time>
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
