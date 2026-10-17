import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getPcpImportSession, invalidatePcpImportSessions } from '@/lib/pcpImportSession.mjs';

// Outside the route lifecycle; token refresh for the same account leaves the job intact.
const authSubscription = supabase.auth.onAuthStateChange?.((_event, session) => {
  invalidatePcpImportSessions(session?.user?.id || null);
});
if (import.meta.hot) import.meta.hot.dispose(() => authSubscription?.data?.subscription?.unsubscribe());

export function usePcpImportSession() {
  const { user } = useAuth();
  const context = getWorkspaceContext();
  const ownerId = user?.id || null;
  const sectorId = context?.id || null;
  const session = useMemo(() => getPcpImportSession(ownerId, sectorId), [ownerId, sectorId]);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot, session.getSnapshot);
  return { session, snapshot };
}
export function usePcpImportField(session, snapshot, name) {
  const setter = useCallback(value => session.set(name, value), [session, name]);
  return [snapshot[name], setter];
}
