import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { ConversationList } from '../src/features/messaging/conversation-list';
import { MessageBubble } from '../src/features/messaging/message-bubble';
import type { Conversation } from '../src/features/messaging/types';
import type { MessagingService } from '../src/features/messaging/messaging-service';

vi.mock('../src/services/storage-service', () => ({
  getImageSources: (_bucket: string, path: string) => ({src: `/photos/${path}`, srcSet: `/photos/small/${path} 100w, /photos/large/${path} 200w`}),
}));
afterEach(cleanup);
it('uses profile variants in direct-chat rows', () => {
  const c: Conversation = {id:'c',kind:'DIRECT',classId:null,name:'An Nguyen',avatarPath:'an.webp',members:[],lastMessagePreview:'Hello',lastMessageAt:null,lastReadAt:null,unreadCount:0};
  const view = render(<ConversationList conversations={[c]} selectedId={null} onSelect={() => {}} />);
  expect(view.container.querySelector('img')?.getAttribute('srcset')).toContain('200w');
  expect(view.container.querySelector('img')?.getAttribute('sizes')).toBe('36px');
});
it('uses sender variants in message bubbles and falls back to initials for broken photos', () => {
  const view = render(<ul><MessageBubble kind="DIRECT" service={{} as MessagingService} onRetry={() => {}} data={{key:'m',messageId:'m',mine:false,system:false,senderName:'An Nguyen',senderAvatarPath:'an.webp',body:'Hi',attachment:null,createdAt:'2026-12-29T00:00:00Z',sendState:'SENT'}} /></ul>);
  const image = view.container.querySelector('img')!;
  expect(image.getAttribute('srcset')).toContain('100w');
  expect(image.getAttribute('sizes')).toBe('28px');
  fireEvent.error(image);
  expect(view.container.querySelector('.pw-avatar')?.textContent).toBe('AN');
});
