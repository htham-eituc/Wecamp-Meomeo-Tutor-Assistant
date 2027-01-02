import { chatServiceId, useConversations } from "./queries";
import { useServerQuery } from "../../hooks/use-server-query";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";

import { EmptyState } from "../../components/common/empty-state";
import { Banner, Button, Tabs, TextField, ToastRegion, type ToastItem } from "../../components/ui";
import { useNarrowScreen } from "../../hooks/use-narrow-screen";
import { SEARCH_DEBOUNCE_MS } from "./constants";
import { ConversationList } from "./conversation-list";
import { InfoPanel } from "./info-panel";
import { getMessagingService } from "./messaging-service";
import { NewChatDialog } from "./new-chat-dialog";
import { countUnreadConversations, filterConversations } from "./search";
import { SearchResults } from "./search-results";
import { Thread } from "./thread";
import type { ConversationFilter, CurrentUser } from "./types";
import { useDebouncedValue } from "./use-debounced-value";
import "./messaging.css";

type Props = {
  currentUser: CurrentUser;
};


const FILTER_TABS: { id: ConversationFilter; label: string }[] = [
  { id: "ALL", label: "All" },
  { id: "UNREAD", label: "Unread" },
  { id: "GROUPS", label: "Groups" },
];

export function MessagesScreen({ currentUser }: Props) {
  const narrow = useNarrowScreen();
  const service = getMessagingService(currentUser);
  const [searchParams, setSearchParams] = useSearchParams();
  const classParam = useRef(searchParams.get("class"));
  const conversationsQuery = useConversations(service);
  const conversations = conversationsQuery.data ?? [];
  const setConversations = conversationsQuery.setData;
  const status = conversationsQuery.data ? "ready" : conversationsQuery.isError ? "error" : "loading";
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [filter, setFilter] = useState<ConversationFilter>("ALL");
  const [query, setQuery] = useState("");
  const [notice, setNotice] = useState("");
  const [newChatOpen, setNewChatOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const isTutor = currentUser.role === "TUTOR";

  const debounced = useDebouncedValue(query.trim(), SEARCH_DEBOUNCE_MS);
  const searching = query.trim() !== "" && debounced !== "";

  const refresh = () => { void conversationsQuery.refetch(); };
  useEffect(() => {
    const data = conversationsQuery.data;
    const wanted = classParam.current;
    if (!data || !wanted) return;
    classParam.current = null;
    const chat = data.find(conversation => conversation.classId === wanted);
    if (chat) setSelectedId(chat.id);
    else setNotice("This conversation is not available");
    setSearchParams({}, { replace: true });
  }, [conversationsQuery.data, setSearchParams]);
  const searchQuery = useServerQuery(["chat", "search", chatServiceId(service), debounced, filter], () => service.searchMessages(debounced, filter), { enabled: searching, staleTime: 30_000, gcTime: 60_000 });
  const searchReady = searching && !searchQuery.isPending;
  const search = { failed: searchQuery.isError };
  const hits = searchQuery.data ?? [];

  function open(id: string, messageId: string | null = null) {
    setSelectedId(id);
    setFocusMessageId(messageId);
    setInfoOpen(false);
  }

  function reload() { void conversationsQuery.refetch(); }

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const showInfo = infoOpen && selected !== null;
  const visible = filterConversations(conversations, filter);
  const unreadTotal = countUnreadConversations(conversations);

  let resultsAnnouncement = "";
  if (searchReady && !search.failed) resultsAnnouncement = hits.length === 0 ? "No results" : `${hits.length} ${hits.length === 1 ? "result" : "results"}`;

  const emptyList = (() => {
    if (filter === "UNREAD") return <EmptyState title="No unread conversations" body="You are all caught up." art={null} />;
    if (filter === "GROUPS") return <EmptyState title="No group conversations" body="Class groups and group chats appear here." art={null} />;
    return <EmptyState title="No conversations yet" body="Class groups and direct conversations appear here." art={null} />;
  })();

  const listPane = (
    <div className="msg-pane msg-pane--list">
      <div className="msg-listhead">
        <div className="msg-listhead__row">
          <h1 className="msg-listhead__title">Messages</h1>
          {isTutor && (
            <Button variant="ghost" iconOnly icon="edit" title="New chat" aria-label="New chat" onClick={() => setNewChatOpen(true)} />
          )}
        </div>
        <div className="msg-listhead__row">
          <div className="msg-search">
            <TextField
              type="search"
              icon="search"
              aria-label="Search messages"
              placeholder="Search messages"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              autoComplete="off"
            />
            {query && (
              <Button
                className="msg-search__clear"
                variant="ghost"
                size="sm"
                iconOnly
                icon="x"
                aria-label="Clear search"
                onClick={() => setQuery("")}
              />
            )}
          </div>
        </div>
        <Tabs
          aria-label="Filter conversations"
          idPrefix="msg-filter"
          activeId={filter}
          onChange={(id) => setFilter(id as ConversationFilter)}
          tabs={FILTER_TABS.map((tab) => (tab.id === "UNREAD" ? { ...tab, count: unreadTotal } : tab))}
        />
      </div>
      <p className="pw-visually-hidden" role="status" aria-live="polite">
        {resultsAnnouncement}
      </p>
      <div role="tabpanel" id={`msg-filter-panel-${filter}`} aria-labelledby={`msg-filter-tab-${filter}`}>
        {searching ? (
          <>
            {!searchReady && <p role="status">Searching...</p>}
            {searchReady && search.failed && (
              <Banner tone="danger" title="Search failed">
                Try again in a moment.
              </Banner>
            )}
            {searchReady && !search.failed && hits.length === 0 && (
              <EmptyState title={`No results for "${debounced}"`} body="Check the spelling or try another word." art={null} />
            )}
            {searchReady && !search.failed && hits.length > 0 && (
              <SearchResults hits={hits} query={debounced} onOpen={(hit) => open(hit.conversation.id, hit.message?.id ?? null)} />
            )}
          </>
        ) : (
          <>
            {status === "error" && (
              <Banner
                tone="danger"
                title="Could not load conversations"
                action={
                  <Button variant="secondary" size="sm" onClick={reload}>
                    Retry
                  </Button>
                }
              />
            )}
            {status === "ready" && visible.length === 0 && emptyList}
            {status === "ready" && visible.length > 0 && (
              <ConversationList conversations={visible} selectedId={selectedId} onSelect={(id) => open(id)} />
            )}
          </>
        )}
      </div>
    </div>
  );

  const threadPane = (
    <div className="msg-pane msg-pane--thread">
      {selected ? (
        <Thread
          key={selected.id}
          service={service}
          conversation={selected}
          currentUser={currentUser}
          onBack={narrow ? () => setSelectedId(null) : undefined}
          onChanged={refresh}
          infoOpen={infoOpen}
          onToggleInfo={() => setInfoOpen((value) => !value)}
          focusMessageId={focusMessageId}
        />
      ) : (
        <p className="msg-placeholder">Select a conversation to read it.</p>
      )}
    </div>
  );

  const infoPane = selected && (
    <div className="msg-pane msg-pane--info">
      <InfoPanel
        key={selected.id}
        service={service}
        conversation={selected}
        currentUser={currentUser}
        onBack={narrow ? () => setInfoOpen(false) : undefined}
        onClose={narrow ? undefined : () => setInfoOpen(false)}
        onChanged={refresh}
        onLeft={() => {
          setInfoOpen(false);
          setSelectedId(null);
          refresh();
          setToasts((current) => [...current, { id: Date.now(), tone: "success", title: "You left the group" }]);
        }}
      />
    </div>
  );

  let panes;
  if (narrow) panes = showInfo ? infoPane : selected ? threadPane : listPane;
  else
    panes = (
      <>
        {listPane}
        {threadPane}
        {showInfo && infoPane}
      </>
    );

  return (
    <>
      {notice && (
        <Banner tone="warning" title={notice} onDismiss={() => setNotice("")} className="mb-4" />
      )}
      <div className={`msg-screen${!narrow && showInfo ? " msg-screen--info" : ""}`}>{panes}</div>
      {newChatOpen && (
        <NewChatDialog
          service={service}
          onClose={() => setNewChatOpen(false)}
          onStarted={(conversation) => {
            setNewChatOpen(false);
            setFilter("ALL");
            setQuery("");
            setConversations((current = []) => (current.some((c) => c.id === conversation.id) ? current : [conversation, ...current]));
            open(conversation.id);
          }}
        />
      )}
      <ToastRegion toasts={toasts} autoDismissMs={5000} onDismiss={(id) => setToasts((current) => current.filter((t) => t.id !== id))} />
    </>
  );
}
