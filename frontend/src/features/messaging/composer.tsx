import { useServerAction } from "../../hooks/use-server-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useComposerDraft, nextDraftToken } from './composer-drafts';
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { InlineFormula, BlockFormula } from './formula-shortcuts';
import { documentText, katexOptions, type DocumentNode } from '@wecamp/messaging';
import { encodeMessage } from "./rich-message";
import { FormulaDialog, type FormulaDraft } from './formula-dialog';
import { AiReplyDialog } from './ai-reply-dialog';

import { Badge, Banner, Button, ConfirmDialog, type BadgeTone } from "../../components/ui";
import { validateImage } from "./attachment-validation";
import { ALLOWED_IMAGE_TYPES } from "./constants";
import { checkCanSend } from "./messages";
import type { MessagingService } from "./messaging-service";
import type { AttachmentStatus, MessageAttachment } from "./types";

const STATUS_TEXT: Record<AttachmentStatus, { label: string; tone: BadgeTone }> = {
  UPLOADING: { label: "Uploading", tone: "neutral" },
  READY: { label: "Ready", tone: "success" },
  FAILED: { label: "Failed", tone: "danger" },
};

type Props = {
  conversationId?: string;
  service: MessagingService;
  onSend: (body: string, attachment: MessageAttachment | null) => void;
  aiMessageId?: string | null;
  onCloseAi?: () => void;
};

function previewFor(file: File): string {
  return typeof URL.createObjectURL === "function" ? URL.createObjectURL(file) : "";
}

export function Composer({ service, onSend, conversationId, aiMessageId, onCloseAi }: Props) {
  const mutate = useServerAction([]);
  const savedDraft = useComposerDraft(service, conversationId);
  const text = savedDraft.doc ? documentText(savedDraft.doc) : '';
  const draft = savedDraft.photo;
  const setDraft = savedDraft.setPhoto;
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [formula, setFormula] = useState<FormulaDraft | null>(null);
  const [replacement, setReplacement] = useState<DocumentNode | null>(null);
  const editor = useEditor({
    content: savedDraft.doc,
    shouldRerenderOnTransaction: true,
    extensions: [StarterKit.configure({ heading: false, blockquote: false, code: false, codeBlock: false, horizontalRule: false,
      link: { openOnClick: false } }), InlineFormula.configure({
        katexOptions: { ...katexOptions, throwOnError: false },
        onClick: (node, pos) => setFormula({ latex: node.attrs.latex, block: false, pos, to: pos + node.nodeSize }),
      }), BlockFormula.configure({
        katexOptions: { ...katexOptions, throwOnError: false },
        onClick: (node, pos) => setFormula({ latex: node.attrs.latex, block: true, pos, to: pos + node.nodeSize }),
      })],
    onUpdate: ({ editor }) => {
      const doc = editor.getJSON() as DocumentNode;
      savedDraft.setDoc(doc);
    },
    editorProps: {
      attributes: { role: "textbox", "aria-label": "Message", "aria-multiline": "true", "data-placeholder": "Write a message" },
      handleKeyDown: (view, event) => {
        if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === 'm') {
          event.preventDefault();
          setFormula({ latex: view.state.doc.textBetween(view.state.selection.from, view.state.selection.to), block: false, to: view.state.selection.to });
          return true;
        }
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
    if (!editor || editor.isDestroyed) return;
    if (savedDraft.doc) {
      if (JSON.stringify(editor.getJSON()) !== JSON.stringify(savedDraft.doc)) {
        editor.commands.setContent(savedDraft.doc, { emitUpdate: false });
      }
    } else if (!editor.isEmpty) editor.commands.clearContent(false);
  }, [editor, savedDraft.doc]);

  function upload(file: File, token: number) {
    mutate(() => service.uploadImageForConversation && conversationId ? service.uploadImageForConversation(conversationId, file) : service.uploadImage(file))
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
    const token = nextDraftToken();
    setNotice("");
    setDraft({ token, file, status: "UPLOADING", attachment: null, previewUrl: previewFor(file) });
    upload(file, token);
  }

  function retryUpload() {
    if (!draft) return;
    const token = nextDraftToken();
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
    try { onSend(encodeMessage(editor?.getHTML() ?? "", text, editor?.getJSON() as DocumentNode), draft?.attachment ?? null); }
    catch (e) { setNotice(e instanceof Error ? e.message : 'Check the message formulas.'); return; }
    editor?.commands.clearContent();
    setDraft(null);
    setNotice("");
  }

  function insertReply(doc: DocumentNode) {
    editor?.commands.setContent(doc);
    savedDraft.setDoc(doc);
    setReplacement(null);
    onCloseAi?.();
    editor?.commands.focus('end');
  }

  return (
    <><form ref={form} className="msg-composer" data-dragging={dragging} onSubmit={submit} noValidate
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
          <div className="msg-formatting" role="group" aria-label="Message formatting" onMouseDown={event => { if (event.button === 0) event.preventDefault(); }}>
            <Button variant="ghost" size="sm" onClick={() => setFormula({ latex: '', block: false, to: editor?.state.selection.to })}>Formula</Button>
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
      <details className="msg-composer-help"><summary>Keyboard &amp; math shortcuts</summary>
      <p className="msg-hint">{editor?.isActive("listItem") ? "Enter for next item · Ctrl/Cmd+Enter to send" : "Enter to send · Shift+Enter for a new line"} · Drop or paste a photo</p>
      <p className="msg-hint">{'Math: type $x^2$ inline or $$x^2$$ on its own line. Ctrl/Cmd+Shift+M opens the formula editor.'}</p>
      </details>
    </form>
    {formula && <FormulaDialog initial={formula} onClose={() => setFormula(null)} onSave={(latex, block) => {
      if (!editor) return;
      const from = formula.pos ?? editor.state.selection.from;
      editor.chain().focus().insertContentAt({ from, to: formula.to ?? from }, { type: block ? 'blockMath' : 'inlineMath', attrs: { latex } }).run();
      setFormula(null);
    }} onDelete={() => {
      if (formula.pos !== undefined) editor?.chain().focus().deleteRange({ from: formula.pos, to: formula.to! }).run();
      setFormula(null);
    }} />}
    {aiMessageId && conversationId && <AiReplyDialog key={aiMessageId} open={!replacement} service={service} conversationId={conversationId} messageId={aiMessageId} onClose={() => onCloseAi?.()} onInsert={doc => {
      if (editor && (!editor.isEmpty || draft)) setReplacement(doc);
      else insertReply(doc);
    }} />}
    {replacement && <ConfirmDialog open title="Replace your message draft?" body="This replaces the text and formulas in your current draft. Any attached photo is kept. You can edit the AI reply before sending." confirmLabel="Replace draft" onCancel={() => setReplacement(null)} onConfirm={() => insertReply(replacement)} />}
    </>
  );
}
