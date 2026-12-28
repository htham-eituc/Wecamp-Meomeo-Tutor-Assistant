import { useEffect, useRef, useState, type FormEvent } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { encodeMessage } from "./rich-message";

import { Badge, Banner, Button, type BadgeTone } from "../../components/ui";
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
  conversationId?: string;
  service: MessagingService;
  onSend: (body: string, attachment: MessageAttachment | null) => void;
};

function previewFor(file: File): string {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
}

export function Composer({ service, onSend, conversationId }: Props) {
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const tokens = useRef(0);
  const previewUrl = draft?.previewUrl ?? "";
  const editor = useEditor({
    shouldRerenderOnTransaction: true,
    extensions: [StarterKit.configure({ heading: false, blockquote: false, code: false, codeBlock: false, horizontalRule: false,
      link: { openOnClick: false } })],
    onUpdate: ({ editor }) => setText(editor.getText({ blockSeparator: "\n" })),
    editorProps: {
      attributes: { role: "textbox", "aria-label": "Message", "aria-multiline": "true", "data-placeholder": "Write a message" },
      handleKeyDown: (view, event) => {
        if (event.key !== "Enter" || event.shiftKey || event.isComposing || view.composing || event.keyCode === 229) return false;
        const { $from } = view.state.selection;
        const inList = Array.from({ length: $from.depth }, (_, index) => $from.node(index + 1).type.name).includes("listItem");
        if (inList && !event.ctrlKey && !event.metaKey) return false;
        event.preventDefault();
        form.current?.requestSubmit();
        return true;
      },
    },
  });

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  function upload(file: File, token: number) {
    (service.uploadImageForConversation && conversationId ? service.uploadImageForConversation(conversationId, file) : service.uploadImage(file))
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
    if (draft) { setNotice("Remove the current photo before attaching another one."); return; }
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
    onSend(encodeMessage(editor?.getHTML() ?? "", text), draft?.attachment ?? null);
    editor?.commands.clearContent();
    setText("");
    setDraft(null);
    setNotice("");
  }

  return (
    <form ref={form} className="msg-composer" data-dragging={dragging} onSubmit={submit} noValidate
      onDragEnter={event => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault(); dragDepth.current += 1; setDragging(true);
      }}
      onDragOver={event => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }}
      onDragLeave={event => { event.preventDefault(); dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDragging(false); }}
      onDropCapture={event => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault(); event.stopPropagation(); dragDepth.current = 0; setDragging(false);
        if (event.dataTransfer.files.length > 1) { setNotice("Attach one photo per message."); return; }
        handleFile(event.dataTransfer.files[0]);
      }}
      onPasteCapture={event => {
        if (!event.clipboardData.files.length) return;
        event.preventDefault(); event.stopPropagation();
        if (event.clipboardData.files.length > 1) { setNotice("Attach one photo per message."); return; }
        handleFile(event.clipboardData.files[0]);
      }}>
      {dragging && <div className="msg-drop-helper" role="status">Drop a photo to attach</div>}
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
        <div className="msg-composer__field">
          <EditorContent editor={editor} className="msg-editor" data-empty={!text.trim()} />
          <div className="msg-composer__footer">
          <div className="msg-formatting" role="group" aria-label="Message formatting">
            <Button variant="ghost" size="sm" title="Bold (Ctrl+B)" aria-label="Bold" aria-pressed={editor?.isActive("bold") ?? false} onClick={() => editor?.chain().focus().toggleBold().run()}><strong>B</strong></Button>
            <Button variant="ghost" size="sm" title="Italic (Ctrl+I)" aria-label="Italic" aria-pressed={editor?.isActive("italic") ?? false} onClick={() => editor?.chain().focus().toggleItalic().run()}><em>I</em></Button>
            <Button variant="ghost" size="sm" title="Bullet list" aria-label="Bullet list" aria-pressed={editor?.isActive("bulletList") ?? false} onClick={() => editor?.chain().focus().toggleBulletList().run()}>• List</Button>
          </div>
          <div className="msg-composer__buttons">
            <Button variant="ghost" size="sm" iconOnly icon="upload" title="Attach photo" aria-label="Attach image" onClick={() => fileInput.current?.click()} />
            <Button type="submit" size="sm" icon="arrow-up-right" disabled={blockedByAttachment || !check.ok}>Send</Button>
          </div>
          </div>
        </div>
      </div>
      <p className="msg-hint">{editor?.isActive("listItem") ? "Enter for next item · Ctrl/Cmd+Enter to send" : "Enter to send · Shift+Enter for a new line"} · Drop or paste a photo</p>
    </form>
  );
}
