import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MATH_PREFIX, parseDocument, type Reply } from '@wecamp/messaging';
import { Composer } from '../src/features/messaging/composer';
import { AiReplyDialog } from '../src/features/messaging/ai-reply-dialog';
import { MessageContent } from '../src/features/messaging/message-content';
import { messageText } from '../src/features/messaging/rich-message';
import type { MessagingService } from '../src/features/messaging/messaging-service';

beforeAll(() => {
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  document.elementFromPoint = () => document.body;
  window.HTMLElement.prototype.scrollIntoView = () => undefined;
});
afterEach(cleanup);
const reply: Reply = { blocks: [
  { type: 'step', content: [{ type: 'text', value: 'A helpful step' }] },
  { type: 'paragraph', content: [{ type: 'text', value: 'Consider ' }, { type: 'math', value: 'x^2' }] },
  { type: 'math', content: [{ type: 'math', value: 'x+1=2' }] },
] };
function service() { return { generateReply: vi.fn().mockResolvedValue(reply) } as unknown as MessagingService; }

it('inserts, edits, converts and deletes a formula with a live preview; formula-only messages can be sent', async () => {
  const send = vi.fn();
  const view = render(<Composer service={service()} onSend={send} />);
  await userEvent.click(screen.getByRole('button', { name: 'Formula' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'LaTeX' }), { target: { value: '\\frac{1}{2}' } });
  expect(screen.getByLabelText('Formula preview').querySelector('.katex')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Save formula' }));
  expect((screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement).disabled).toBe(false);
  const formula = view.container.querySelector('.tiptap-mathematics-render')!;
  fireEvent.click(formula);
  expect((screen.getByRole('textbox', { name: 'LaTeX' }) as HTMLTextAreaElement).value).toBe('\\frac{1}{2}');
  fireEvent.change(screen.getByRole('textbox', { name: 'LaTeX' }), { target: { value: 'x^2=4' } });
  await userEvent.click(screen.getByRole('checkbox', { name: 'Display as block' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save formula' }));
  expect(view.container.querySelector('[data-type="block-math"]')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(send).toHaveBeenCalledTimes(1);
  const body = send.mock.calls[0][0] as string;
  expect(body.startsWith(MATH_PREFIX)).toBe(true);
  expect(messageText(body).trim()).toBe('x^2=4');
  expect(parseDocument(body)?.content?.some(n => n.type === 'blockMath')).toBe(true);
  expect(body).not.toContain('katex');
  await userEvent.click(screen.getByRole('button', { name: 'Formula' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'LaTeX' }), { target: { value: 'x' } });
  await userEvent.click(screen.getByRole('button', { name: 'Save formula' }));
  fireEvent.click(view.container.querySelector('.tiptap-mathematics-render')!);
  await userEvent.click(screen.getByRole('button', { name: 'Delete formula' }));
  expect(view.container.querySelector('.tiptap-mathematics-render')).toBeNull();
});

it('rejects invalid formulas without changing the draft', async () => {
  const send = vi.fn();
  render(<Composer service={service()} onSend={send} />);
  await userEvent.click(screen.getByRole('button', { name: 'Formula' }));
  fireEvent.change(screen.getByRole('textbox', { name: 'LaTeX' }), { target: { value: '\\href{javascript:alert(1)}{x}' } });
  expect((screen.getByRole('button', { name: 'Save formula' }) as HTMLButtonElement).disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
});
it.each([['$x^2$', 'inlineMath'], ['$$x^2$$', 'blockMath']])('types %s directly without opening the formula dialog', async (input, nodeType) => {
  const send = vi.fn();
  const view = render(<Composer service={service()} onSend={send} />);
  await userEvent.type(screen.getByRole('textbox', { name: 'Message' }), input);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(view.container.querySelector('.tiptap-mathematics-render')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  const doc = parseDocument(send.mock.calls[0][0]);
  expect(JSON.stringify(doc)).toContain(`"type":"${nodeType}"`);
  expect(messageText(send.mock.calls[0][0]).trim()).toBe('x^2');
});
it('opens the formula editor with a keyboard shortcut and leaves invalid typed LaTeX as text', async () => {
  render(<Composer service={service()} onSend={() => {}} />);
  const box = screen.getByRole('textbox', { name: 'Message' });
  await userEvent.type(box, '$\\invalidcommand$');
  expect(box.querySelector('.tiptap-mathematics-render')).toBeNull();
  await userEvent.keyboard('{Control>}{Shift>}m{/Shift}{/Control}');
  expect(screen.getByRole('dialog', { name: 'Insert formula' })).toBeTruthy();
});

it('renders structured formulas and rich text safely alongside legacy messages', () => {
  const body = MATH_PREFIX + JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: '<img src=x onerror=alert(1)>', marks: [{ type: 'bold' }] },
    { type: 'inlineMath', attrs: { latex: 'x^2' } },
  ] }, { type: 'blockMath', attrs: { latex: '\\frac{1}{2}' } }] });
  const view = render(<MessageContent body={body} />);
  expect(view.container.querySelectorAll('.katex')).toHaveLength(2);
  expect(view.container.querySelector('img')).toBeNull();
  expect(view.container.querySelector('strong')?.textContent).toContain('<img');
  view.rerender(<MessageContent body="meomeo-rich-v1:<p><strong>Existing rich message</strong></p>" />);
  expect(view.container.querySelector('strong')?.textContent).toBe('Existing rich message');
  view.rerender(<MessageContent body="<b>Plain text</b>" />);
  expect(view.container.querySelector('b')).toBeNull();
  view.rerender(<MessageContent body={MATH_PREFIX + '{'} />);
  expect(view.container.textContent).toContain('could not be displayed');
});

it.each(['hint', 'solution', 'explanation'] as const)('previews and regenerates %s with teacher options, without sending', async strategy => {
  const api = service(), insert = vi.fn();
  render(<AiReplyDialog service={api} conversationId="c" messageId="m" onClose={() => {}} onInsert={insert} />);
  fireEvent.change(screen.getByLabelText('Strategy'), { target: { value: strategy } });
  fireEvent.change(screen.getByLabelText('Detail level'), { target: { value: 'detailed' } });
  fireEvent.change(screen.getByLabelText('Custom instructions'), { target: { value: 'Grade 8, in Vietnamese' } });
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  expect(await screen.findByLabelText('AI reply preview')).toBeTruthy();
  expect(api.generateReply).toHaveBeenCalledWith({ conversationId: 'c', messageId: 'm', strategy, detail: 'detailed', instructions: 'Grade 8, in Vietnamese' }, expect.any(AbortSignal));
  expect(insert).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
  await screen.findByLabelText('AI reply preview');
  expect(api.generateReply).toHaveBeenCalledTimes(2);
  await userEvent.click(screen.getByRole('button', { name: 'Insert into composer' }));
  expect(insert).toHaveBeenCalledTimes(1);
});

it('requires confirmation to replace a draft, retains preview on cancel, and leaves inserted content editable until Send', async () => {
  const api = service(), send = vi.fn(), close = vi.fn();
  const view = render(<Composer service={api} conversationId="c" onSend={send} aiMessageId="m" onCloseAi={close} />);
  // The draft can exist before or during generation; the insertion check reads the current editor.
  const editor = screen.getByRole('textbox', { name: 'Message' });
  await userEvent.type(editor, 'Existing draft');
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  await screen.findByLabelText('AI reply preview');
  await userEvent.click(screen.getByRole('button', { name: 'Insert into composer' }));
  expect(screen.getByRole('alertdialog').textContent).toContain('Replace your message draft?');
  expect(editor.textContent).toBe('Existing draft');
  expect(send).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.getByLabelText('AI reply preview')).toBeTruthy();
  expect(editor.textContent).toBe('Existing draft');
  await userEvent.click(screen.getByRole('button', { name: 'Insert into composer' }));
  await userEvent.click(screen.getByRole('button', { name: 'Replace draft' }));
  expect(close).toHaveBeenCalledTimes(1);
  expect(editor.textContent).toContain('A helpful step');
  expect(send).not.toHaveBeenCalled();
  view.rerender(<Composer service={api} conversationId="c" onSend={send} aiMessageId={null} onCloseAi={close} />);
  await userEvent.type(editor, ' Teacher edit');
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(send).toHaveBeenCalledTimes(1);
  expect(messageText(send.mock.calls[0][0])).toContain('Teacher edit');
  expect(messageText(send.mock.calls[0][0])).toContain('x+1=2');
});

it('inserts into an empty composer without sending or asking to replace a draft', async () => {
  const send = vi.fn();
  render(<Composer service={service()} conversationId="c" onSend={send} aiMessageId="m" onCloseAi={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  await screen.findByLabelText('AI reply preview');
  await userEvent.click(screen.getByRole('button', { name: 'Insert into composer' }));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(screen.getByRole('textbox', { name: 'Message' }).textContent).toContain('A helpful step');
  expect(send).not.toHaveBeenCalled();
});

it('keeps drafts intact on AI errors and rejects invalid provider content', async () => {
  const api = service(), send = vi.fn();
  vi.mocked(api.generateReply!).mockRejectedValueOnce(new Error('AI unavailable')).mockResolvedValueOnce({ blocks: [] });
  render(<Composer service={api} conversationId="c" onSend={send} aiMessageId="m" />);
  const editor = screen.getByRole('textbox', { name: 'Message' });
  await userEvent.type(editor, 'Keep this draft');
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  expect(await screen.findByText('AI unavailable')).toBeTruthy();
  expect(editor.textContent).toBe('Keep this draft');
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  await waitFor(() => expect(screen.getByText('Invalid AI response.')).toBeTruthy());
  expect(screen.queryByLabelText('AI reply preview')).toBeNull();
  expect(editor.textContent).toBe('Keep this draft');
  expect(send).not.toHaveBeenCalled();
});

it('shows the Meodesk animation during generation and cancels on close', async () => {
  const api = service(); let signal: AbortSignal | undefined;
  vi.mocked(api.generateReply!).mockImplementation((_options, currentSignal) => {
    signal = currentSignal;
    return new Promise(() => {});
  });
  const view = render(<AiReplyDialog service={api} conversationId="c" messageId="m" onClose={() => {}} onInsert={() => {}} />);
  await userEvent.click(screen.getByRole('button', { name: 'Generate reply' }));
  expect(signal?.aborted).toBe(false);
  expect(screen.getByRole('status').textContent).toContain('Preparing your AI reply');
  expect(view.container.querySelector('.logo-loader__logo')).toBeTruthy();
  expect((screen.getByRole('button', { name: 'Insert into composer' }) as HTMLButtonElement).disabled).toBe(true);
  view.unmount();
  expect(signal?.aborted).toBe(true);
});
