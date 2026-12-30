import { useEffect, useState } from "react";

import { Banner, Button, Dialog } from "../../components/ui";
import { AttachmentImage } from "./attachment-image";
import type { MessagingService } from "./messaging-service";
import type { MediaItem } from "./types";
import { cachedMedia, loadMedia } from './media-cache';

type Props = {
  service: MessagingService;
  conversationId: string;
  /** Changes when something new may have been shared, so the grid reloads. */
  version: string | null;
};

export function MediaGrid({ service, conversationId, version }: Props) {
  const [items, setItems] = useState<MediaItem[]>(() => cachedMedia(service, conversationId, version) ?? []);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(() => cachedMedia(service, conversationId, version) ? 'ready' : 'loading');
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState<MediaItem | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadMedia(service, conversationId, version, attempt > 0)
      .then((data) => {
        if (cancelled) return;
        setItems(data);
        setStatus("ready");
      })
      .catch(() => {
        if (!cancelled) setStatus("error");
      });
    return () => {
      cancelled = true;
    };
  }, [service, conversationId, version, attempt]);

  return (
    <section className="msg-info__section" aria-labelledby={`media-${conversationId}`}>
      <h3 className="msg-info__heading" id={`media-${conversationId}`}>
        Media
      </h3>
      {status === "loading" && <p role="status">Loading media...</p>}
      {status === "error" && (
        <Banner
          tone="danger"
          title="Could not load media"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                setStatus("loading");
                setAttempt((value) => value + 1);
              }}
            >
              Retry
            </Button>
          }
        />
      )}
      {status === "ready" && items.length === 0 && <p className="msg-hint">No media yet</p>}
      {status === "ready" && items.length > 0 && (
        <ul className="msg-media">
          {items.map((item) => (
            <li key={item.messageId} className="msg-media__tile">
              <AttachmentImage
                service={service}
                attachmentId={item.attachment.id}
                fileName={item.attachment.fileName}
                onOpen={() => setOpen(item)}
              />
            </li>
          ))}
        </ul>
      )}
      {open && (
        <Dialog open title={open.attachment.fileName} description={`Shared by ${open.senderName}`} size="lg" onClose={() => setOpen(null)}>
          <AttachmentImage service={service} attachmentId={open.attachment.id} fileName={open.attachment.fileName} large />
        </Dialog>
      )}
    </section>
  );
}
