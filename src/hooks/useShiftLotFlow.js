import { useMemo } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';
import { useShiftCenterRouteQueue } from '@/hooks/useShiftCenterRouteQueue';
import {
  fetchLotOrdersForBatches, fetchLotRouteMetrics, fetchShiftCenterSummary, fetchStalledPieces, rankLots, summarizeStalledPieces,
} from '@/lib/shiftCenter';
import { fetchShiftMachineStatusSources } from '@/lib/shiftMachineStatus';

const REFRESH_MS = 60_000;
const SLOW_REFRESH_MS = 5 * REFRESH_MS;
const LIVE_REFRESH_MS = 20_000;
const EMPTY = Object.freeze([]);
// Mesmo orçamento da Central do Turno: avisos do tempo real não relêem antes do intervalo e erro espera o Atualizar.
const budget = ms => ({ manualRecoveryOnError: true, minRefreshIntervalMs: ms, recoveryStaleTimeMs: ms });
const QUERY = { refetchOnWindowFocus: false, refetchOnReconnect: false, retry: 1, staleTime: 30_000, refetchInterval: REFRESH_MS };

/** Raiz das chaves da Central do Turno. O tempo real já invalida 'shift-center'. */
export const shiftCenterQueryKey = (userId, sectorId, today) => ['shift-center', userId, sectorId, today];

/**
 * Leituras do fluxo dos lotes, nas MESMAS chaves e com o mesmo orçamento da Central do
 * Turno: Painel, Central e Modo TV compartilham o cache e o tempo real, sem consulta duplicada.
 * Lotes e reposições: resumo da Central. Roteiro por pedido: get_lot_route_stage_progress
 * (até 2 leituras por vez). Pedidos: production_lots. Peças paradas e máquinas: as da Central.
 */
export function useShiftLotFlow({ userId, scope, today, enabled = true, lots = true, withMachines = false, withStalled = true, selectedLot = '' }) {
  const lotsEnabled = enabled && lots;
  const key = useMemo(() => shiftCenterQueryKey(userId, scope?.id, today), [userId, scope?.id, today]);
  const readRoute = useShiftCenterRouteQueue({ scopeKey: `${userId}:${scope?.id}:${scope?.generation || 'legacy'}`, selectedLot });
  const summary = useQuery({ queryKey: [...key, 'summary'], ...QUERY, meta: budget(LIVE_REFRESH_MS), enabled: enabled && Boolean(scope?.id),
    queryFn: ({ signal }) => fetchShiftCenterSummary({ signal }) });
  const ranked = useMemo(() => rankLots(summary.data?.lots), [summary.data]);
  const lotIds = useMemo(() => (lotsEnabled ? (summary.data?.lots || []).map(lot => lot.batch_id).filter(Boolean) : EMPTY), [lotsEnabled, summary.data]);
  const routeQueries = useQueries({ queries: lotIds.map(id => ({
    queryKey: [...key, 'route', id], queryFn: ({ signal }) => readRoute(id, signal, queuedSignal => fetchLotRouteMetrics(id, { signal: queuedSignal })),
    retry: false, retryOnMount: false, refetchOnWindowFocus: false, refetchOnReconnect: false, staleTime: SLOW_REFRESH_MS,
    refetchInterval: query => (query.state.error ? false : SLOW_REFRESH_MS), meta: budget(SLOW_REFRESH_MS),
  })) });
  const routeStamp = routeQueries.map(query => query.dataUpdatedAt).join(',');
  // routeStamp resume as respostas: a lista de consultas muda de identidade a cada render.
  const routes = useMemo(() => Object.fromEntries(lotIds.map((id, index) => [id, routeQueries[index]?.data]).filter(([, data]) => data)), [lotIds, routeStamp]);
  const routeErrors = routeQueries.filter(query => query.isError).length;
  const routePending = routeQueries.filter(query => query.isLoading).length;
  const idsKey = [...lotIds].sort().join(',');
  const orders = useQuery({ queryKey: [...key, 'lot-orders', idsKey], enabled: lotsEnabled && lotIds.length > 0, ...QUERY, refetchInterval: false,
    staleTime: 2 * SLOW_REFRESH_MS, meta: budget(2 * SLOW_REFRESH_MS), queryFn: ({ signal }) => fetchLotOrdersForBatches(lotIds, { signal }) });
  const openLots = ranked.active;
  const stalledQuery = useQuery({ queryKey: [...key, 'stalled', openLots.map(lot => lot.batch_id).join(',')], enabled: lotsEnabled && withStalled && openLots.length > 0,
    ...QUERY, refetchInterval: SLOW_REFRESH_MS, staleTime: SLOW_REFRESH_MS, meta: budget(SLOW_REFRESH_MS),
    queryFn: ({ signal }) => fetchStalledPieces(openLots.map(lot => lot.batch_id), { signal }) });
  const stalled = useMemo(() => (stalledQuery.data ? summarizeStalledPieces(stalledQuery.data, openLots)
    : lotsEnabled && summary.data && !openLots.length ? { total: 0, byStage: [], byLot: [] } : null), [stalledQuery.data, openLots, lotsEnabled, summary.data]);
  const machineSources = useQuery({ queryKey: [...key, 'machine-status'], enabled: enabled && withMachines,
    queryFn: ({ signal }) => fetchShiftMachineStatusSources({ date: today, signal }),
    refetchInterval: 60_000, staleTime: 30_000, retry: false, refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 60_000, recoveryStaleTimeMs: 60_000 } });
  const replacementAgeByLot = useMemo(() => {
    const map = new Map();
    for (const row of summary.data?.replacements?.by_lot || []) {
      const time = Date.parse(row.oldest_at || '');
      if (!row.general_lot_code || !Number.isFinite(time)) continue;
      if (!map.has(row.general_lot_code) || time < map.get(row.general_lot_code)) map.set(row.general_lot_code, time);
    }
    return map;
  }, [summary.data]);
  return {
    key, summary, ranked, routes, routeErrors, routePending, orders, stalled, stalledQuery, machineSources, replacementAgeByLot,
    loading: lotsEnabled && (summary.isLoading || (lotIds.length > 0 && Object.keys(routes).length === 0 && routePending > 0)),
    error: summary.isError, updatedAt: Math.max(summary.dataUpdatedAt || 0, ...routeQueries.map(query => query.dataUpdatedAt || 0)),
  };
}
