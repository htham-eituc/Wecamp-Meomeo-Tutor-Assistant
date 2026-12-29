import { Avatar } from "../../components/ui";
import { messageText } from "./rich-message";
import { formatMessageTime, kindLabel } from "./messages";
import { makeSnippet } from "./search";
import type { SearchHit } from "./types";

type Props = {
  hits: SearchHit[];
  query: string;
  onOpen: (hit: SearchHit) => void;
};

function Highlighted({ text, query }: { text: string; query: string }) {
  const snippet = makeSnippet(text, query);
  if (!snippet) return <>{text.length > 120 ? `${text.slice(0, 120)}…` : text}</>;
  return (
    <>
      {snippet.before}
      <mark className="msg-mark">{snippet.match}</mark>
      {snippet.after}
    </>
  );
}

export function SearchResults({ hits, query, onOpen }: Props) {
  return (
    <ul className="msg-list" aria-label="Search results">
      {hits.map((hit) => (
        <li key={`${hit.conversation.id}:${hit.message?.id ?? "name"}`}>
          <button type="button" className="msg-row" onClick={() => onOpen(hit)}>
            <Avatar name={hit.conversation.name} avatarPath={hit.conversation.avatarPath} />
            <span className="msg-row__main">
              <span className="msg-row__name">
                {hit.message ? hit.conversation.name : <Highlighted text={hit.conversation.name} query={query} />}
              </span>
              <span className="msg-row__kind">{kindLabel(hit.conversation.kind)}</span>
              <span className="msg-row__preview">
                {hit.message ? <Highlighted text={messageText(hit.message.body)} query={query} /> : "Name matches"}
              </span>
            </span>
            {hit.message && (
              <span className="msg-row__side">
                <time dateTime={hit.message.createdAt}>{formatMessageTime(hit.message.createdAt)}</time>
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
