import { useEffect, useState } from "react";

import { Button } from "../../components/ui";
import type { MessagingService } from "./messaging-service";
import { cachedImageUrl, invalidateImageUrl, loadImageUrl } from './media-cache';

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
  const [state, setState] = useState<{ status: "loading" | "ready" | "error"; url: string }>(() => {
    const url = cachedImageUrl(service, attachmentId);
    return { status: url ? 'ready' : 'loading', url: url ?? '' };
  });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    loadImageUrl(service, attachmentId, attempt > 0)
      .then((url) => {
        if (!cancelled) setState({ status: "ready", url });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "error", url: "" });
      });
    return () => {
      cancelled = true;
    };
  }, [service, attachmentId, attempt]);

  if (state.status === "error") {
    return (
      <div className="msg-image msg-image--failed">
        <span role="alert">Image preview failed</span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => {
            setState({ status: "loading", url: "" });
            setAttempt((value) => value + 1);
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
      onError={() => { invalidateImageUrl(service, attachmentId); setState({ status: "error", url: "" }); }}
    />
  );
  if (!onOpen) return image;
  return (
    <button type="button" className="msg-media__open" aria-label={`Open ${fileName}`} onClick={onOpen}>
      {image}
    </button>
  );
}
