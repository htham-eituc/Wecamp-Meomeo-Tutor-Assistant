import { chatServiceId } from "./queries";
import { useServerQuery } from "../../hooks/use-server-query";
import { useState } from "react";

import { Button } from "../../components/ui";
import type { MessagingService } from "./messaging-service";

type Props = {
  service: MessagingService;
  attachmentId: string;
  fileName: string;
  /** When set, the loaded image is a button that calls this (used by the media grid). */
  onOpen?: () => void;
  large?: boolean;
};

/** Loads a signed URL. A failure here never touches the message; Retry only asks for the URL again. */
export function AttachmentImage({ service, attachmentId, fileName, onOpen, large }: Props) {
  const query = useServerQuery(["chat", "image", chatServiceId(service), attachmentId], () => service.getAttachmentUrl(attachmentId), { staleTime: 240_000, gcTime: 240_000 });
  const [failedUrl, setFailedUrl] = useState<string>();
  const state = { status: query.isError || (query.data && query.data === failedUrl) ? "error" : query.isPending ? "loading" : "ready", url: query.data ?? "" };

  if (state.status === "error") {
    return (
      <div className="msg-image msg-image--failed">
        <span role="alert">Image preview failed</span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setFailedUrl(undefined);
            void query.refetch();
          }}
        >
          Retry
        </Button>
      </div>
    );
  }
  if (state.status === "loading") {
    return <p className="msg-image msg-image--loading" role="status">Loading image...</p>;
  }
  const image = (
    <img
      className={`msg-image${large ? " msg-image--large" : ""}`}
      src={state.url}
      alt={onOpen ? "" : fileName}
      onError={() => { setFailedUrl(query.data); }}
    />
  );
  if (!onOpen) return image;
  return (
    <button type="button" className="msg-media__open" aria-label={`Open ${fileName}`} onClick={onOpen}>
      {image}
    </button>
  );
}
