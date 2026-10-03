import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CURRENT_USER_KEY } from '@/hooks/queries/useCurrentUser';
import { API_URL } from '@/config/api';

export const PresenceHeartbeat = (): null => {
  const cache = useQueryClient();
  useEffect(() => {
    let lastSent = 0;
    let inFlight = false;
    let controller: AbortController | undefined;
    const ping = async () => {
      const user = cache.getQueryData<{ id?: number }>(CURRENT_USER_KEY);
      if (document.visibilityState !== 'visible' || !user?.id ||
          !localStorage.getItem('access_token') || inFlight || Date.now() - lastSent < 60000) return;
      lastSent = Date.now();
      inFlight = true;
      controller = new AbortController();
      const timeout = window.setTimeout(() => controller?.abort(), 10000);
      try {
        // Cookies authenticate the actor. Never send an ID or client-supplied timestamp.
        await fetch(`${API_URL.replace(/\/$/, '')}/users/presence/`, {
          method: 'POST', credentials: 'include', headers: { 'X-User-Active': '1' },
          signal: controller.signal,
        });
      } catch { /* Presence must not interrupt the user's work. */ }
      finally { window.clearTimeout(timeout); inFlight = false; }
    };
    void ping();
    const timer = window.setInterval(() => { void ping(); }, 15000);
    const onVisible = () => { if (document.visibilityState === 'visible') void ping(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      controller?.abort();
    };
  }, [cache]);
  return null;
};
