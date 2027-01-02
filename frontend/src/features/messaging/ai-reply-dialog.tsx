import { useServerAction } from "../../hooks/use-server-query";
import { useEffect, useRef, useState } from 'react';
import { MATH_PREFIX, replyToDocument, validateReply, type DocumentNode, type Reply, type ReplyOptions } from '@wecamp/messaging';
import { Banner, Button, Dialog } from '../../components/ui';
import { MessageContent } from './message-content';
import type { MessagingService } from './messaging-service';
import { LogoLoader } from '../../components/common/logo-loader';

export function AiReplyDialog({ service, conversationId, messageId, onClose, onInsert, open = true }: {
  service: MessagingService; conversationId: string; messageId: string;
  onClose: () => void; onInsert: (doc: DocumentNode) => void;
  open?: boolean;
}) {
  const mutate = useServerAction([]);
  const [strategy, setStrategy] = useState<ReplyOptions['strategy']>('hint');
  const [detail, setDetail] = useState<ReplyOptions['detail']>('standard');
  const [instructions, setInstructions] = useState('');
  const [reply, setReply] = useState<Reply | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function generate() {
    request.current?.abort();
    const controller = new AbortController(); request.current = controller;
    setBusy(true); setError(''); setReply(null);
    try {
      if (!service.generateReply) throw new Error('AI replies are unavailable in this environment.');
      const result = await mutate(() => service.generateReply!({ conversationId, messageId, strategy, detail, instructions }, controller.signal));
      if (!controller.signal.aborted) setReply(validateReply(result));
    } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : 'AI reply failed. Try again.'); }
    finally { if (!controller.signal.aborted) setBusy(false); }
  }
  function changed() { setReply(null); setError(''); }
  return <Dialog open={open} size="lg" title="AI Reply" description="Generate a draft for the selected student message. Review it for accuracy before sending." onClose={onClose} footer={<>
    <Button variant="secondary" onClick={onClose}>Close</Button>
    <Button variant="secondary" disabled={busy} onClick={() => void generate()}>{busy ? 'Generating…' : reply ? 'Regenerate' : 'Generate reply'}</Button>
    <Button disabled={!reply || busy} onClick={() => { if (reply) onInsert(replyToDocument(reply)); }}>Insert into composer</Button>
  </>}>
    <div className="msg-ai-options">
      <label className="msg-ai-field">Strategy<select aria-label="Strategy" disabled={busy} value={strategy} onChange={e => { setStrategy(e.target.value as ReplyOptions['strategy']); changed(); }}>
        <option value="hint">Hint</option><option value="solution">Solution</option><option value="explanation">Explanation</option>
      </select></label>
      <label className="msg-ai-field">Detail level<select aria-label="Detail level" disabled={busy} value={detail} onChange={e => { setDetail(e.target.value as ReplyOptions['detail']); changed(); }}>
        <option value="brief">Brief</option><option value="standard">Standard</option><option value="detailed">Detailed</option>
      </select></label>
    </div>
    <label className="msg-ai-field">Custom instructions (optional)<textarea aria-label="Custom instructions" disabled={busy} maxLength={1500} value={instructions} onChange={e => { setInstructions(e.target.value); changed(); }} placeholder="For example: explain at grade 8 level" /></label>
    {busy && <div className="msg-ai-loading" aria-busy="true"><LogoLoader message="Preparing your AI reply" detail="Reading the question and drafting an explanation. This can take up to two minutes. Your draft is safe." /></div>}
    {error && <Banner tone="danger">{error}</Banner>}
    {reply && <div className="msg-ai-preview" aria-label="AI reply preview"><MessageContent body={MATH_PREFIX + JSON.stringify(replyToDocument(reply))} /></div>}
  </Dialog>;
}
