import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
import { getPcpImportSession } from '@/lib/pcpImportSession';

export function usePcpImportSession() {
  const { user } = useAuth();
  const workspace = useSectorWorkspace();
  const runtime = sectorRuntime.snapshot();
  const context = workspace?.context || runtime.context;
  const sectorId = context?.id || (!runtime.enabled ? 'legacy' : '');
  const session = useMemo(() => getPcpImportSession(user?.id, sectorId), [user?.id, sectorId]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  useEffect(() => { if (user?.id && sectorId) void session.hydrate(); }, [session, user?.id, sectorId]);
  return { session, state, scope: { accountId: user?.id, sectorId, generation: context?.generation } };
}
