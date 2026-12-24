import { useEffect, useRef, useState, type FormEvent } from "react";

import { Badge, Banner, Button, TextField, type BadgeTone } from "../../components/ui";
import { validateImage } from "./attachment-validation";
import { ALLOWED_IMAGE_TYPES } from "./constants";
import { checkCanSend } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { AttachmentStatus, MessageAttachment } from "./types";

type Draft = {
  token: number;
  file: File;
  status: AttachmentStatus;
  attachment: MessageAttachment | null;
  previewUrl: string;
};

const STATUS_TEXT: Record<AttachmentStatus, { label: string; tone: BadgeTone }> = {
  UPLOADING: { label: "Uploading", tone: "neutral" },
  READY: { label: "Ready", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};

type Props = {
  service: MessagingService;
  onSend: (body: string, attachment: MessageAttachment | null) => void;
};

function previewFor(file: File): string {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
}

export function Composer({ service, onSend }: Props) {
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const tokens = useRef(0);
  const previewUrl = draft?.previewUrl ?? "";

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function upload(file: File, token: number) {
    service
      .uploadImage(file)
      .then((attachment) => {
        setDraft((current) =>
          current?.token === token ? { ...current, status: "READY", attachment: { id: attachment.id, fileName: attachment.fileName, mimeType: attachment.mimeType } } : current,
        );
      })
      .catch((error: unknown) => {
        setDraft((current) => (current?.token === token ? { ...current, status: "FAILED", attachment: null } : current));
        setNotice(error instanceof Error ? error.message : "The image could not be uploaded.");
      });
  }

  function handleFile(file: File | undefined) {
    if (!file) return;
    const problem = validateImage(file);
    if (problem) {
      setNotice(problem);
      return;
    }
    tokens.current += 1;
    setNotice("");
    setDraft({ token: tokens.current, file, status: "UPLOADING", attachment: null, previewUrl: previewFor(file) });
    upload(file, tokens.current);
  }

  function retryUpload() {
    if (!draft) return;
    tokens.current += 1;
    const token = tokens.current;
    setNotice("");
    setDraft({ ...draft, token, status: "UPLOADING" });
    upload(draft.file, token);
  }

  const check = checkCanSend(text, draft);
  const blockedByAttachment = draft !== null && draft.status !== "READY";

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!check.ok) {
      setNotice(check.reason);
      return;
    }
    onSend(text, draft?.attachment ?? null);
    setText("");
    setDraft(null);
    setNotice("");
  }

  return (
    <form className="msg-composer" onSubmit={submit} noValidate>
      {notice && (
        <Banner tone="danger" onDismiss={() => setNotice("")}>
          {notice}
        </Banner>
      )}
      {draft && (
        <div className="msg-chip" aria-label="Attached image">
          {draft.previewUrl && <img className="msg-chip__thumb" src={draft.previewUrl} alt="" />}
          <span className="msg-chip__name">{draft.file.name}</span>
          <Badge tone={STATUS_TEXT[draft.status].tone}>{STATUS_TEXT[draft.status].label}</Badge>
          {draft.status === "FAILED" && (
            <Button variant="secondary" size="sm" onClick={retryUpload}>
              Retry upload
            </Button>
          )}
          <Button variant="ghost" size="sm" onClick={() => setDraft(null)} aria-label={`Remove ${draft.file.name}`}>
            Remove
          </Button>
        </div>
      )}
      {blockedByAttachment && !check.ok && <p className="msg-hint">{check.reason}</p>}
      <div className="msg-composer__row">
        <input
          ref={fileInput}
          type="file"
          className="pw-visually-hidden"
          accept={ALLOWED_IMAGE_TYPES.join(",")}
          tabIndex={-1}
          aria-hidden="true"
          onChange={(event) => {
            handleFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        <Button
          variant="secondary"
          iconOnly
          icon="upload"
          aria-label="Attach image"
          onClick={() => fileInput.current?.click()}
        />
        <TextField
          className="msg-composer__field"
          aria-label="Message"
          placeholder="Write a message"
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoComplete="off"
        />
        <Button type="submit" icon="arrow-up-right" disabled={blockedByAttachment}>
          Send
        </Button>
      </div>
    </form>
  );
}
