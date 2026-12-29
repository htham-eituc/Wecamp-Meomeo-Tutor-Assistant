import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MediaGrid } from '../src/features/messaging/media-grid';
import { loadImageUrl, loadMedia } from '../src/features/messaging/media-cache';
import type { MessagingService } from '../src/features/messaging/messaging-service';
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
function service() {
  return { listMediaForConversation: vi.fn().mockResolvedValue([{ messageId: 'm', senderName: 'Student', createdAt: '', attachment: { id: 'a', fileName: 'question.png', mimeType: 'image/png' } }]), getAttachmentUrl: vi.fn().mockResolvedValue('https://example.test/image') } as unknown as MessagingService;
}
it('reopens media immediately without refetching the list or image URLs', async () => {
  const api = service();
  const first = render(<MediaGrid service={api} conversationId="c" version="v1" />);
  await screen.findByRole('button', { name: 'Open question.png' });
  first.unmount();
  render(<MediaGrid service={api} conversationId="c" version="v1" />);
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
