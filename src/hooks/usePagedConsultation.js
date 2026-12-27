import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { assertOrderConsultationRevision, loadOrderConsultationPage, loadOrderConsultationMissingPage } from '@/lib/orderConsultationService';
import { consultationProgress } from '@/lib/orderConsultationModel.mjs';
import { isAuthAccessDeniedError } from '@/lib/authErrors';
import { retryConsultationRead, consultationReadRetryDelay } from '@/lib/consultationReadRetry';
import { consultationViewRequestKey } from '@/lib/orderConsultationViewRequest';

export const CONSULTATION_REVISION_POLL_MS = 10000;

/** Keep position anchors across revisions of the same authorized view. */
export function usePagedConsultation({ enabled, sector, kind, id, summary, missingOnly, filters, page, pageSize, setPage, refresh }) {
  const [cursors, setCursors] = useState({ scope: '', values: [null] });
  const [blockedScope, setBlockedScope] = useState(null);
  const [recoveryFailure, setRecoveryFailure] = useState(null);
  const restarted = useRef(null);
  const lastConfirmed = useRef(null);
  // Conferência de revisão de reserva: os avisos em tempo real continuam
  // chegando na hora; este intervalo só cobre um aviso perdido. A 4 s, cada
  // tela aberta fazia 15 consultas por minuto e disputava o banco com as demais.
  const [refreshBudget] = useState(() => CONSULTATION_REVISION_POLL_MS + Math.floor(Math.random() * 400));
  const authority = [sector?.accountId, sector?.id, sector?.generation, kind, id];
  const revisionScope = JSON.stringify([...authority, summary?.revision]);
  const scope = JSON.stringify([...authority, missingOnly, missingOnly ? summary?.official_import?.id : null, filters, pageSize]);
  const queryScope = JSON.stringify([scope, summary?.revision]);
  const knownCursors = cursors.scope === scope ? cursors.values : [null];
  const after = knownCursors[page - 1];
  const canonicalTotals = filters.category === 'all' && filters.status === 'all'
    && !String(filters.measureSearch || '').trim() && !String(filters.descriptionSearch || '').trim()
    && !String(filters.search || '').trim();
  const confirmed = lastConfirmed.current;
  const cachedTotals = confirmed?.scope === scope && confirmed.view.revision === summary?.revision
    ? confirmed.view : null;
  const includeTotals = !canonicalTotals && !cachedTotals;
  const requestedView = { filters, missingOnly, after, pageSize };
  const atomicPage = enabled && after !== undefined && summary?.initial_request_key === consultationViewRequestKey(requestedView)
    && summary?.initial_page?.revision === summary.revision ? summary.initial_page : undefined;
  const seededPage = atomicPage || (enabled && !summary?.initial_request_key && page === 1 && canonicalTotals && filters.population === 'original'
    && summary?.initial_missing === Boolean(missingOnly) && pageSize === (missingOnly ? 3 : 50)
    && summary?.initial_page?.revision === summary.revision ? summary.initial_page : undefined);
  const initialData = seededPage && filters.routeMode ? {
    ...seededPage, rows: seededPage.rows.map(row => ({ ...row, progress: consultationProgress(row, { routeMode: filters.routeMode }) })),
  } : seededPage;
  const queryKey = ['order-consultation-page', queryScope, after];
  const revisionQuery = useQuery({
    queryKey: ['order-consultation-revision', sector?.accountId, sector?.id, sector?.generation, kind, id, summary?.revision],
    // An atomic page already proved this revision. Give it a full polling
    // interval before checking again, even while collections keep arriving.
    initialData: atomicPage ? true : undefined,
    queryFn: async ({ signal }) => { await assertOrderConsultationRevision({ kind, id, revision: summary.revision }, sector.id, signal); return true; },
    enabled: Boolean(enabled && summary?.found && summary.revision != null && blockedScope !== revisionScope), retry: false,
    // Resource revisions are the bounded fallback when a realtime message is
    // lost. Poll only this small contract; pages and summaries stay demand-led.
    staleTime: 30000, gcTime: 120000, refetchOnWindowFocus: false,
    refetchInterval: refreshBudget, refetchIntervalInBackground: false,
    meta: { revisionTracked: true, minRefreshIntervalMs: refreshBudget, recoveryStaleTimeMs: 15000,
      consultationRevision: { kind, id, sectorId: sector?.id } },
  });
  const query = useQuery({
    queryKey,
    initialData,
    queryFn: ({ signal }) => missingOnly
      ? loadOrderConsultationMissingPage({ id, revision: summary.revision, after, pageSize, filters, includeTotals }, sector.id, signal)
      : loadOrderConsultationPage({ kind, id, revision: summary.revision, after, pageSize, filters, includeTotals }, sector.id, signal),
    enabled: Boolean(enabled && summary?.found && summary.revision != null && blockedScope !== revisionScope
      && !revisionQuery.isError && (page === 1 || after != null)),
    retry: (count, error) => error?.revisionChanged || /CONSULTATION_REVISION_CHANGED/.test(error?.message || '') ? false : retryConsultationRead(count, error),
    retryDelay: consultationReadRetryDelay, staleTime: 15000, gcTime: 120000, refetchOnWindowFocus: false,
    meta: { manualRecoveryOnError: true, minRefreshIntervalMs: 10000, consultationRevisionManaged: true },
  });
  useEffect(() => {
    if (!enabled || !query.data?.has_more || query.data.next_after == null) return;
    setCursors(previous => {
      const values = previous.scope === scope ? [...previous.values] : [null];
      if (values[page] === query.data.next_after) return previous;
      return { scope, values: [...values.slice(0, page), query.data.next_after] };
    });
  }, [enabled, scope, page, query.data]);
  useEffect(() => { if (enabled) setPage(1); }, [enabled, scope, setPage]);
  useEffect(() => {
    const error = query.error || revisionQuery.error;
    if (!enabled || !(error?.revisionChanged || /CONSULTATION_REVISION_CHANGED/.test(error?.message || '') || error?.code === '42501') || restarted.current === revisionScope) return;
    restarted.current = revisionScope;
    // A stale cursor cannot recover by replaying its old revision. Hold this
    // entire scope until the summary supplies a new revision or a manual retry
    // validates it. Shared invalidations must not restart a rejected page.
    setBlockedScope(revisionScope);
    setRecoveryFailure(null);
    let current = true;
    void Promise.resolve(refresh({ cancelRefetch: false })).then(result => {
      if (!current) return;
      const failure = result?.error || (result?.data?.revision === summary?.revision
        ? new Error('Não foi possível atualizar a situação das peças. Tente novamente.') : null);
      if (failure) setRecoveryFailure({ scope: revisionScope, error: failure });
    }).catch(error => { if (current) setRecoveryFailure({ scope: revisionScope, error }); });
    return () => { current = false; };
  }, [enabled, revisionScope, summary?.revision, query.error, revisionQuery.error, refresh]);
  const retry = async () => {
    const checked = await revisionQuery.refetch({ cancelRefetch: false });
    if (!checked.error) {
      const pageResult = await query.refetch({ cancelRefetch: false });
      if (!pageResult.error) {
        restarted.current = null;
        setBlockedScope(null);
        setRecoveryFailure(null);
      }
      if (pageResult.error?.revisionChanged) return refresh({ cancelRefetch: false });
      return pageResult;
    }
    return refresh({ cancelRefetch: false });
  };
  const readError = query.error || revisionQuery.error;
  const revisionBlocked = blockedScope === revisionScope || revisionQuery.error?.revisionChanged;
  const denied = isAuthAccessDeniedError(query.error) || isAuthAccessDeniedError(revisionQuery.error);
  const result = enabled && !denied && !revisionBlocked && query.data
    && String(query.data.revision) === String(summary?.revision) ? query.data : null;
  const population = filters.population === 'replacement' ? 'replacement' : 'original';
  const canonicalSummary = (missingOnly ? summary?.missing_summary_by_population : summary?.summary_by_population)?.[population];
  const totals = result?.filtered_records != null ? result : canonicalTotals && canonicalSummary
    ? { filtered_records: canonicalSummary.records, filtered_quantity: canonicalSummary.quantity } : cachedTotals;
  const pastEnd = Boolean(result && page > 1 && result.rows.length === 0);
  const fresh = Boolean(result && totals && !pastEnd && !readError);
  const canDisplay = enabled && summary?.found && !denied;
  const previous = canDisplay && lastConfirmed.current?.scope === scope ? lastConfirmed.current : null;
  const nextView = canDisplay && canonicalSummary ? {
    ...summary, rows: result?.rows || [], summary: canonicalSummary, population, page, page_size: pageSize, has_more: Boolean(result?.has_more),
    filtered_records: totals?.filtered_records ?? 0, filtered_quantity: totals?.filtered_quantity ?? 0,
    page_pending: (!result || !totals || pastEnd) && !readError && !revisionBlocked,
    // Totals of a new filter are unknown until its first page arrives: never show them as zero.
    totals_pending: !totals && !readError && !revisionBlocked,
    page_error: readError?.message || (revisionBlocked ? 'A composição mudou. Atualize a consulta.' : null),
  } : null;
  useLayoutEffect(() => {
    if (!canDisplay) lastConfirmed.current = null;
    else if (fresh && nextView) lastConfirmed.current = { scope, view: nextView };
  });
  useEffect(() => { if (pastEnd) setPage(page - 1); }, [pastEnd, page, setPage]);
  const view = !summary?.found ? summary : fresh || !previous ? nextView : previous.view;
  const isRetainingView = Boolean(previous && !fresh);
  const recoveryError = recoveryFailure?.scope === revisionScope ? recoveryFailure.error : null;
  // A revision notification is normal live data, not a failed screen. Keep
  // the confirmed view interactive until its replacement arrives atomically.
  const isRefreshing = isRetainingView && !recoveryError && Boolean(readError?.revisionChanged
    || /CONSULTATION_REVISION_CHANGED/.test(readError?.message || ''));
  return { query, revisionQuery, view, result, scope, retry, isRetainingView, isRefreshing, recoveryError, denied, requestedView };
}

