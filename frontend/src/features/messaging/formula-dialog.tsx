import { useState } from 'react';
import { normalizeLatex } from '@wecamp/messaging';
import { Button, Dialog } from '../../components/ui';
import { Formula } from './message-content';

export type FormulaDraft = { latex: string; block: boolean; pos?: number; to?: number };
export function FormulaDialog({ initial, onClose, onSave, onDelete }: {
  initial: FormulaDraft; onClose: () => void; onSave: (latex: string, block: boolean) => void; onDelete: () => void;
}) {
  const [latex, setLatex] = useState(initial.latex);
  const [block, setBlock] = useState(initial.block);
  let error = '';
  try { normalizeLatex(latex); } catch (e) { error = e instanceof Error ? e.message : 'Invalid LaTeX'; }
  return <Dialog open title={initial.pos === undefined ? 'Insert formula' : 'Edit formula'} onClose={onClose} footer={<>
    {initial.pos !== undefined && <Button variant="danger-solid" onClick={onDelete}>Delete formula</Button>}
    <Button variant="secondary" onClick={onClose}>Cancel</Button>
    <Button disabled={!!error} onClick={() => onSave(normalizeLatex(latex), block)}>Save formula</Button>
  </>}>
    <label className="msg-ai-field">LaTeX<textarea aria-label="LaTeX" maxLength={2000} value={latex} onChange={e => setLatex(e.target.value)} placeholder="x^2 + y^2 = z^2" /></label>
    <label><input type="checkbox" checked={block} onChange={e => setBlock(e.target.checked)} /> Display as block</label>
    <div className="msg-formula-preview" aria-label="Formula preview">{error ? <p role="status">{error}</p> : <Formula latex={latex} block={block} />}</div>
  </Dialog>;
}
