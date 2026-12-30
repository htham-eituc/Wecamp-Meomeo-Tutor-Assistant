import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { Sidebar } from '../src/components/layout/sidebar';
import { tutorNavItems, studentNavItems } from '../src/components/layout/nav-items';
import { useUnreadMessagesForService } from '../src/features/messaging/use-unread-messages';
import type { MessagingService } from '../src/features/messaging/messaging-service';
beforeEach(() => { vi.spyOn(document,'hidden','get').mockReturnValue(false); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function Nav({service, student=false}:{service:MessagingService;student?:boolean}) {
  const unread = useUnreadMessagesForService(service);
  return <MemoryRouter><Sidebar items={student ? studentNavItems : tutorNavItems} isOpen onClose={() => {}} hasUnreadMessages={unread} /></MemoryRouter>;
}
it.each([false,true])('updates the Messages dot on incoming and read events (student=%s)', async student => {
  const hasUnreadMessages = vi.fn().mockResolvedValue(false);
  let refresh!: () => void;
  const unsubscribe = vi.fn();
  const service = {hasUnreadMessages,subscribe: (_id:string, fn:()=>void) => {refresh=fn;return unsubscribe;}} as unknown as MessagingService;
  const view = render(<Nav service={service} student={student} />);
  await waitFor(() => expect(hasUnreadMessages).toHaveBeenCalledOnce());
  expect(screen.queryByRole('img',{name:'Unread messages'})).toBeNull();
  hasUnreadMessages.mockResolvedValue(true);
  act(() => refresh());
  const dot = await screen.findByRole('img',{name:'Unread messages'});
  expect(dot.closest('a')?.getAttribute('href')).toBe(student ? '/student/messages' : '/tutor/messages');
  hasUnreadMessages.mockResolvedValue(false);
  act(() => refresh());
  await waitFor(() => expect(screen.queryByRole('img',{name:'Unread messages'})).toBeNull());
  view.unmount(); expect(unsubscribe).toHaveBeenCalledOnce();
});
it('does not carry the previous account unread state into a different service', async () => {
  const first = {hasUnreadMessages: vi.fn().mockResolvedValue(true)} as unknown as MessagingService;
  const second = {hasUnreadMessages: vi.fn().mockResolvedValue(false)} as unknown as MessagingService;
  const view = render(<Nav service={first} />);
  await screen.findByRole('img',{name:'Unread messages'});
  view.rerender(<Nav service={second} />);
  expect(screen.queryByRole('img',{name:'Unread messages'})).toBeNull();
});
