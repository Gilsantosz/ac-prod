import { useEffect, useState } from 'react';
import { notifySessionChange, resumeOperatorSession, suspendOperatorSession } from '@/lib/operatorSessionService';
import { collectionExitMinutes } from '@/lib/sessionPolicy';
import { getCachedSystemSettings } from '@/lib/systemSettingsService';

/**
 * Saída da Coleta: o operador fica guardado pelo prazo de Configurações > Acessos e
 * sessões e volta ao mesmo posto sem novo login. Chame antes de `useOperatorSession`,
 * que já precisa enxergar o operador retomado no primeiro render.
 */
export function useOperatorSessionExit() {
  const [resumed] = useState(() => resumeOperatorSession({ notify: false }));

  useEffect(() => {
    if (resumed) notifySessionChange();
    else resumeOperatorSession();
    return () => { void suspendOperatorSession(collectionExitMinutes(getCachedSystemSettings())); };
  }, [resumed]);

  return resumed;
}
