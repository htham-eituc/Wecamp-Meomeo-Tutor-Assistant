import type { Conversation, ConversationFilter, Message, SearchHit } from "./types";
import { messageText } from "./rich-message";

/** Lower case and remove accents, one character for one character, so match positions stay valid. */
export function foldText(text: string): string {
  let result = "";
  for (const character of text) {
    if (character.length > 1) {
      result += character;
      continue;
    }
    const lower = character.toLowerCase() === "đ" ? "d" : character.toLowerCase();
    const base = lower.normalize("NFD").replace(/\p{M}/gu, "");
    result += base.length === 1 ? base : lower;
  }
  return result;
}

export type TextMatch = { start: number; end: number };

export function findMatch(text: string, query: string): TextMatch | null {
  const needle = foldText(query.trim());
  if (needle === "") return null;
  const start = foldText(text).indexOf(needle);
  return start < 0 ? null : { start, end: start + needle.length };
}

export type Snippet = { before: string; match: string; after: string };

/** A short piece of `text` around the first match, for a search result. */
export function makeSnippet(text: string, query: string, radius = 36): Snippet | null {
  const found = findMatch(text, query);
  if (!found) return null;
  const from = Math.max(0, found.start - radius);
  const to = Math.min(text.length, found.end + radius);
  return {
    before: (from > 0 ? "..." : "") + text.slice(from, found.start),
    match: text.slice(found.start, found.end),
    after: text.slice(found.end, to) + (to < text.length ? "..." : ""),
  };
}

export function matchesFilter(conversation: Conversation, filter: ConversationFilter): boolean {
  if (filter === "UNREAD") return conversation.unreadCount > 0;
  if (filter === "GROUPS") return conversation.kind !== "DIRECT";
  return true;
}

export function filterConversations(conversations: readonly Conversation[], filter: ConversationFilter): Conversation[] {
  return conversations.filter((conversation) => matchesFilter(conversation, filter));
}

export function countUnreadConversations(conversations: readonly Conversation[]): number {
  return conversations.filter((conversation) => conversation.unreadCount > 0).length;
}

const MAX_MESSAGE_HITS_PER_CONVERSATION = 3;

/**
 * Search conversation names and message text, then apply the filter.
 * A blank query finds nothing. Newest matching message first within a conversation.
 */
export function runSearch(
  items: readonly { conversation: Conversation; messages: readonly Message[] }[],
  query: string,
  filter: ConversationFilter,
): SearchHit[] {
  if (query.trim() === "") return [];
  const hits: SearchHit[] = [];
  for (const { conversation, messages } of items) {
    if (!matchesFilter(conversation, filter)) continue;
    if (findMatch(conversation.name, query)) hits.push({ conversation, message: null });
    const matching = messages
      .filter((message) => !message.system && findMatch(messageText(message.body), query))
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .slice(0, MAX_MESSAGE_HITS_PER_CONVERSATION);
    for (const message of matching) hits.push({ conversation, message });
  }
  return hits;
}
