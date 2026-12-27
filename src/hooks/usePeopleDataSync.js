import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { useAuth } from '@/lib/AuthContext';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { PEOPLE_REFRESH_STORAGE_KEY, invalidatePeopleQueries, requestProfileRefresh } from '@/lib/peopleRefresh';

export const PEOPLE_SYNC_INTERVAL_MS = 30_000;

export function usePeopleDataSync({ realtimeEnabled = true } = {}) {
  const client = useQueryClient();
  const { user } = useAuth();
  const scope = getWorkspaceContext();
  useEffect(() => {
    if (!user?.id || !scope?.id || scope.active !== true || scope.accountId !== user.id) return undefined;
    let disposed = false, refreshing = false;
    const current = () => {
      const next = getWorkspaceContext();
      return !disposed && next?.id === scope.id && next?.accountId === scope.accountId && next?.generation === scope.generation;
    };
    const refresh = async (recoveryOnly = false) => {
      if (!current() || refreshing || document.visibilityState === 'hidden' || navigator.onLine === false) return;
      refreshing = true;
      try { await invalidatePeopleQueries(client, { recoveryOnly: recoveryOnly === true }); } catch { /* Queries retain their own error and retry states. */ }
      finally { refreshing = false; }
    };
    const ownProfileChanged = () => { if (!current()) return; requestProfileRefresh(); void refresh(); };
    const receive = event => {
      if (event.key !== PEOPLE_REFRESH_STORAGE_KEY || !event.newValue || !current()) return;
      try {
        const signal = JSON.parse(event.newValue);
        if (typeof signal.nonce !== 'string') return;
        if (signal.profileId === user.id) requestProfileRefresh();
        if (signal.sectorId === scope.id || signal.profileId === user.id) void refresh();
      } catch { /* An invalid signal is not an authorization or data source. */ }
    };
    // Both tables are already published by this project's Realtime service.
    // RLS and the workspace transport still decide which changes are visible.
    let channel;
    try {
      if (realtimeEnabled) {
        channel = supabase.channel(`people-registry:${user.id}:${scope.id}:${scope.generation}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles', filter: `id=eq.${user.id}` }, ownProfileChanged)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'operators' }, () => void refresh())
          .subscribe();
      }
    } catch { /* Timed recovery also handles unavailable/missed Realtime events. */ }
    const timer = window.setInterval(() => void refresh(true), PEOPLE_SYNC_INTERVAL_MS);
    window.addEventListener('storage', receive);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener('storage', receive);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      document.removeEventListener('visibilitychange', refresh);
      if (channel) void Promise.resolve(supabase.removeChannel(channel)).catch(() => {});
    };
  }, [client, user?.id, scope?.id, scope?.accountId, scope?.generation, scope?.active, realtimeEnabled]);
}
