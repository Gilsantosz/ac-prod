import { useCallback, useRef } from 'react';
import { useAuth } from '@/lib/AuthContext';
import { canUserViewRoute, canUserEditRoute } from '@/config/appRoutes';

export function usePageAccess(path) {
  const { user } = useAuth();
  const canEdit = canUserEditRoute(user, path);
  const allowed = useRef(canEdit);
  allowed.current = canEdit;
  const guardMutation = useCallback(mutation => (...args) => {
    if (!allowed.current) throw new Error('Sua conta possui somente consulta nesta página. A edição não está autorizada.');
    return mutation(...args);
  }, []);
  return { canView: canUserViewRoute(user, path), canEdit, guardMutation };
}
