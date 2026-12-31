import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Thread } from '../src/features/messaging/thread';
import type { MessagingService } from '../src/features/messaging/messaging-service';
import type { Conversation, CurrentUser, Message } from '../src/features/messaging/types';

const at = '2026-12-29T00:00:00Z';
const message = (id: string, senderId: string, senderRole: 'TUTOR' | 'STUDENT'): Message => ({
  id, conversationId: 'c', clientRequestId: id, senderId, senderRole, senderName: senderId, body: 'Question', attachment: null, createdAt: at,
});
vi.mock('../src/features/messaging/use-thread', () => ({ useThread: () => ({
  status: 'ready', messages: [message('own', 'teacher', 'TUTOR'), message('other-teacher', 'colleague', 'TUTOR'), message('student-message', 'student', 'STUDENT'), message('former-student-message', 'former-student', 'STUDENT')],
  pending: [], announcement: { text: '' }, send: vi.fn(), retry: vi.fn(), reload: vi.fn(),
}) }));
afterEach(cleanup);
const conversation: Conversation = { id: 'c', kind: 'GROUP', classId: null, name: 'Math', members: [{ id: 'teacher', name: 'Teacher', role: 'TUTOR' }, { id: 'student', name: 'Student', role: 'STUDENT' }], lastMessagePreview: '', lastMessageAt: null, lastReadAt: null, unreadCount: 0 };
function thread(currentUser: CurrentUser) {
  return <Thread service={{} as MessagingService} conversation={conversation} currentUser={currentUser} onChanged={() => {}} infoOpen={false} onToggleInfo={() => {}} />;
}
it('offers AI Reply to tutors only on student messages, including historical senders', () => {
  render(thread({ id: 'teacher', name: 'Teacher', role: 'TUTOR' }));
  const actions = screen.getAllByRole('button', { name: 'AI Reply' });
  expect(actions).toHaveLength(2);
  expect(actions[0].closest('li')?.querySelector('[data-message-id]')?.getAttribute('data-message-id')).toBe('student-message');
  expect(actions[1].closest('li')?.querySelector('[data-message-id]')?.getAttribute('data-message-id')).toBe('former-student-message');
  expect(actions[0].closest('.msg-bubble')).toBeNull();
  fireEvent.click(actions[0]);
  expect(screen.getByRole('dialog', { name: 'AI Reply' })).toBeTruthy();
});
it('does not offer AI Reply to students', () => {
  render(thread({ id: 'student', name: 'Student', role: 'STUDENT' }));
  expect(screen.queryByRole('button', { name: 'AI Reply' })).toBeNull();
});
