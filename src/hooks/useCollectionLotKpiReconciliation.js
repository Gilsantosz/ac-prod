import { useEffect } from 'react';
import { scheduleCollectionLotKpiReconciliation } from '@/hooks/collectionLotKpiReconciliation';

export function useCollectionLotKpiReconciliation({ queryClient, cellName, machineId, stale }) {
  useEffect(() => {
    if (!stale) return undefined;
    return scheduleCollectionLotKpiReconciliation({ queryClient, cellName, machineId });
    // Lot identities stay live in the cache and snapshot guards. Changing them
    // must not postpone these deadlines during continuous collection.
  }, [queryClient, cellName, machineId, stale]);
}
