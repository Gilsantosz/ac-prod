import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/lib/supabaseClient';
import { createProductionRevisionRecovery } from '@/lib/productionRevisionRecovery.mjs';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { subscribeProductionRefresh } from '@/lib/productionRefreshTransport';
import { scheduleCollectionQueryInvalidation } from '@/hooks/collectionQueryInvalidation';
import { invalidateConsultationIdentifierReads } from '@/lib/consultationIdentifierReadCache';
import { CONSULTATION_REVISION_QUERY_ROOT, createConsultationRevisionInvalidator } from '@/lib/consultationResourceInvalidation.mjs';
import {
  PRODUCTION_TABLE_QUERY_KEYS as TABLE_TO_QUERY_KEYS,
  PRODUCTION_REALTIME_TABLES as REALTIME_TABLES,
  PRODUCTION_RECOVERY_QUERY_KEYS,
  startProductionRealtimeRecovery,
} from '@/lib/productionRealtimePolicy';

function cleanChannelPart(value) {
  return String(value || 'all').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
}
const CONSULTATION_IDENTIFIER_TABLES = new Set(['promob_import_batches', 'production_pieces', 'production_lots', 'production_orders']);

/** One global subscription outside collection routes. Every refresh retains
 * the query's own user/sector scope and RLS; no broadcast quantity is added. */
export function useProductionRealtimeSync(options = {}) {
  const { enabled = true, cellName, machineId, channelName = 'production-realtime-sync' } = options;
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return undefined;
    let disposed = false;
    const invalidateConsultationRevision = createConsultationRevisionInvalidator({
      queryClient, getScope: getWorkspaceContext, enqueue: scheduleCollectionQueryInvalidation,
    });
    const triggerInvalidate = (queryKey, eventCell = null, eventMachine = null, eventOperator = null, forceRefresh = false) => {
      if (disposed) return;
      const scoped = ['stageReadings', 'collection-kpis'].includes(queryKey[0]);
      const predicate = scoped ? (query) => (
        (!eventCell || !query.queryKey?.[1]
          || String(query.queryKey[1]).toLowerCase() === String(eventCell).toLowerCase())
        && (!eventMachine || !query.queryKey?.[2] || query.queryKey[2] === eventMachine)
      ) : queryKey[0] === 'operator-shift-kpis' ? (query) => (
        !eventOperator || query.queryKey?.[1] === eventOperator
      ) : undefined;
      scheduleCollectionQueryInvalidation(queryClient, { queryKey, predicate, forceRefresh, remote: true, skipRevisionManagedConsultation: true },
        JSON.stringify([queryKey, eventCell, eventMachine, eventOperator]));
    };
    const recoverAllActive = ({untrackedOnly=false}={}) => {
      PRODUCTION_RECOVERY_QUERY_KEYS.forEach(queryKey => {
        if (queryKey[0] === CONSULTATION_REVISION_QUERY_ROOT) {
          invalidateConsultationRevision(null, { recoveryOnly: true, untrackedOnly });
          return;
        }
        scheduleCollectionQueryInvalidation(queryClient,
          { queryKey, recoveryOnly: true, untrackedOnly, skipRevisionManagedConsultation: true }, JSON.stringify(['recovery', queryKey,untrackedOnly]));
      });
    };
    const revisionRecovery = createProductionRevisionRecovery({
      getScope: getWorkspaceContext,
      readRevision: async signal => { const {data,error}=await supabase.rpc('get_production_refresh_revision_v1').abortSignal(signal);if(error)throw error;return data; },
      onFallback: recoverAllActive,
      onTables: tables => { if(tables===null){PRODUCTION_RECOVERY_QUERY_KEYS.forEach(queryKey=>{
        if(queryKey[0]===CONSULTATION_REVISION_QUERY_ROOT){invalidateConsultationRevision(null,{revisionTrackedOnly:true,forceRefresh:true});return;}
        scheduleCollectionQueryInvalidation(queryClient,{queryKey,revisionTrackedOnly:true,forceRefresh:true,skipRevisionManagedConsultation:true},JSON.stringify(['initial-revision',queryKey]));
      });return;}
        if (tables.some(table => CONSULTATION_IDENTIFIER_TABLES.has(table))) invalidateConsultationIdentifierReads();
        // A remote revision obeys each projection's refresh budget. Explicit
        // local mutations/manual refresh still invalidate their own queries.
        tables.forEach(table=>{invalidateConsultationRevision({table});(TABLE_TO_QUERY_KEYS[table]||[]).forEach(key=>triggerInvalidate(key));}); },
    });
    const recovery = startProductionRealtimeRecovery(revisionRecovery.check);

    // initialData=[] must not suppress the first authoritative dashboard read.
    const unsubscribeQueryCache = queryClient.getQueryCache().subscribe((event) => {
      const queryKey = event?.query?.queryKey;
      if (event?.type !== 'observerAdded' || !Array.isArray(queryKey)
        || queryKey[0] !== 'production' || queryKey[1] !== 'dashboard') return;
      const state = event.query.state;
      if (Array.isArray(state?.data) && state.data.length === 0 && state.fetchStatus === 'idle') {
        triggerInvalidate(queryKey);
      }
    });

    const handlePayload = (payload) => {
      if (disposed) return;
      const queryKeys = TABLE_TO_QUERY_KEYS[payload.table];
      if (!queryKeys) return;
      if (CONSULTATION_IDENTIFIER_TABLES.has(payload.table)) invalidateConsultationIdentifierReads();
      const newRow = payload.new || {};
      const oldRow = payload.old || {};
      const eventCell = newRow.cell_name || newRow.cell || oldRow.cell_name || oldRow.cell;
      if (cellName && eventCell && String(eventCell).toLowerCase() !== String(cellName).toLowerCase()) return;
      const eventMachine = newRow.machine_id || oldRow.machine_id;
      if (machineId && eventMachine && String(eventMachine) !== String(machineId)) return;
      invalidateConsultationRevision(payload);
      // Always refetch the existing scoped query. Injecting a row into a generic
      // cache key can leak it across filters or count an UPDATE as new production.
      queryKeys.forEach(queryKey => {
        triggerInvalidate(queryKey, eventCell, eventMachine, newRow.operator_id || oldRow.operator_id);
      });
    };

    const realtimeChannelName = [channelName, cleanChannelPart(cellName), cleanChannelPart(machineId),
      Math.random().toString(36).substring(2, 9)].join(':');
    let transport = null;
    try {
      transport = subscribeProductionRefresh(supabase, {
        channelName: realtimeChannelName,
        sectorId: getWorkspaceContext()?.id,
        tables: REALTIME_TABLES,
        onTableChange: handlePayload,
        onRefresh: tables => tables.forEach(table => handlePayload({ table })),
        onStatus: recovery.onStatus,
      });
    } catch (error) {
      console.warn('[Production Realtime] Erro ao registrar canal realtime:', error);
      recovery.onStatus('CHANNEL_ERROR');
    }
    return () => {
      disposed = true;
      recovery.stop();
      revisionRecovery.stop();
      unsubscribeQueryCache();
      transport?.stop();
    };
  }, [queryClient, enabled, cellName, machineId, channelName]);
}

