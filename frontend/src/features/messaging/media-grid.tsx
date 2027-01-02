import { chatServiceId } from "./queries";
import { useServerQuery } from "../../hooks/use-server-query";
import { useState } from "react";

import { Banner, Button, Dialog } from "../../components/ui";
import { AttachmentImage } from "./attachment-image";
import type { MessagingService } from "./messaging-service";
import type { MediaItem } from "./types";

type Props = {
  service: MessagingService;
  conversationId: string;
  /** Changes when something new may have been shared, so the grid reloads. */
  version: string | null;
};

export function MediaGrid({ service, conversationId, version }: Props) {
  const query = useServerQuery(["chat", "media", chatServiceId(service), conversationId, version], () => service.listMediaForConversation(conversationId));
  const items = query.data ?? [];
  const status = query.data ? "ready" : query.isError ? "error" : "loading";
  const [open, setOpen] = useState<MediaItem | null>(null);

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
                void query.refetch();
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
