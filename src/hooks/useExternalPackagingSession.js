import { useCallback, useContext, useMemo, useRef, useSyncExternalStore } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useAuth } from '@/lib/AuthContext';
import { useSectorWorkspace } from '@/components/sectors/SectorWorkspace';
import { externalPackagingScope, getExternalPackagingSession } from '@/lib/externalPackagingSession';

export function useExternalPackagingSession(batchId, sectorId) {
  const { user } = useAuth();
  const { context } = useSectorWorkspace() || {};
  const client = useContext(QueryClientContext);
  const actor = useRef(user); actor.current = user;
  const getActor = useCallback(() => actor.current, []);
  const scope = externalPackagingScope(user, context?.id === sectorId ? context : null, getActor);
  const session = useMemo(() => getExternalPackagingSession(scope, batchId),
    [scope.accountId, scope.sectorId, scope.generation, scope.actorKey, batchId]);
  const state = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return { session, state, scope, client };
}
