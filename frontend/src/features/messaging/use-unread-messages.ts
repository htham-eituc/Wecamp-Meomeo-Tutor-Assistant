import { useEffect, useState } from 'react';
import { useAuth } from '../../auth/auth-context';
import { getMessagingService, type MessagingService } from './messaging-service';

export function useUnreadMessagesForService(service: MessagingService | null) {
  const [state, setState] = useState<{service: MessagingService; unread: boolean} | null>(null);
  useEffect(() => {
    if (!service) return;
    let cancelled = false, pending = false, again = false;
    const refresh = async () => {
      if (document.hidden || !navigator.onLine || cancelled) return;
      if (pending) { again = true; return; }
      pending = true;
      try {
        const unread = service.hasUnreadMessages ? await service.hasUnreadMessages() : (await service.listConversations()).some(c => c.unreadCount > 0);
        if (!cancelled) setState({service, unread});
      } catch { /* Keep the last known unread state on temporary failure. */ }
      finally { pending = false; if (again && !cancelled) { again = false; void refresh(); } }
    };
    void refresh();
    const unsubscribe = service.subscribe?.('*', () => { void refresh(); });
    const timer = window.setInterval(() => { void refresh(); }, 30000);
    const resume = () => { void refresh(); };
    window.addEventListener('online', resume); document.addEventListener('visibilitychange', resume);
    return () => { cancelled = true; unsubscribe?.(); clearInterval(timer); window.removeEventListener('online', resume); document.removeEventListener('visibilitychange', resume); };
  }, [service]);
  return state?.service === service && state.unread;
}

export function useUnreadMessages() {
  const { profile } = useAuth();
  const service = profile ? getMessagingService({id:profile.id,name:profile.fullName,role:profile.role}) : null;
  return useUnreadMessagesForService(service);
}
