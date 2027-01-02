import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from './test-utils';
import { MediaGrid } from '../src/features/messaging/media-grid';
import { QueryClientProvider } from '@tanstack/react-query';
import { createQueryClient, queryKeys } from '../src/lib/query-client';
import { chatServiceId } from '../src/features/messaging/queries';
const client = createQueryClient();
const loadMedia = (api: MessagingService, id: string, version: string) => client.fetchQuery({ queryKey: queryKeys.resource('anonymous', 'chat', 'media', chatServiceId(api), id, version), queryFn: () => api.listMediaForConversation(id), staleTime: 60_000 });
const loadImageUrl = (api: MessagingService, id: string, force = false) => client.fetchQuery({ queryKey: queryKeys.resource('anonymous', 'chat', 'image', chatServiceId(api), id), queryFn: () => api.getAttachmentUrl(id), staleTime: force ? 0 : 240_000 });
import type { MessagingService } from '../src/features/messaging/messaging-service';
afterEach(() => { cleanup(); client.clear(); vi.restoreAllMocks(); });
function service() {
  return { listMediaForConversation: vi.fn().mockResolvedValue([{ messageId: 'm', senderName: 'Student', createdAt: '', attachment: { id: 'a', fileName: 'question.png', mimeType: 'image/png' } }]), getAttachmentUrl: vi.fn().mockResolvedValue('https://example.test/image') } as unknown as MessagingService;
}
it('reopens media immediately without refetching the list or image URLs', async () => {
  const api = service();
  const first = render(<QueryClientProvider client={client}><MediaGrid service={api} conversationId="c" version="v1" /></QueryClientProvider>);
  await screen.findByRole('button', { name: 'Open question.png' });
  await screen.findByRole('presentation');
  first.unmount();
  render(<QueryClientProvider client={client}><MediaGrid service={api} conversationId="c" version="v1" /></QueryClientProvider>);
  expect(screen.queryByText('Loading media...')).toBeNull();
  expect(screen.queryByText('Loading image...')).toBeNull();
  await screen.findByRole('button', { name: 'Open question.png' });
  expect(api.listMediaForConversation).toHaveBeenCalledTimes(1);
  expect(api.getAttachmentUrl).toHaveBeenCalledTimes(1);
});
it('deduplicates requests, refreshes changed conversations and expires signed URLs', async () => {
  const api = service(); let now = 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  await Promise.all([loadMedia(api, 'c', 'v1'), loadMedia(api, 'c', 'v1')]);
  expect(api.listMediaForConversation).toHaveBeenCalledTimes(1);
  await loadMedia(api, 'c', 'v2');
  expect(api.listMediaForConversation).toHaveBeenCalledTimes(2);
  await Promise.all([loadImageUrl(api, 'a'), loadImageUrl(api, 'a')]);
  expect(api.getAttachmentUrl).toHaveBeenCalledTimes(1);
  now += 240001;
  await loadImageUrl(api, 'a');
  expect(api.getAttachmentUrl).toHaveBeenCalledTimes(2);
  await loadImageUrl(api, 'a', true);
  expect(api.getAttachmentUrl).toHaveBeenCalledTimes(3);
});
it('does not cache failures or share private media across user services', async () => {
  const api = service();
  vi.mocked(api.getAttachmentUrl).mockRejectedValueOnce(new Error('Unavailable'));
  await expect(loadImageUrl(api, 'a')).rejects.toThrow('Unavailable');
  await loadImageUrl(api, 'a');
  expect(api.getAttachmentUrl).toHaveBeenCalledTimes(2);
  const other = service(); await loadImageUrl(other, 'a');
  expect(other.getAttachmentUrl).toHaveBeenCalledTimes(1);
});
