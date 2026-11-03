import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { assertOrderConsultationRevision, loadOrderConsultationPage, loadOrderConsultationMissingPage } from '@/lib/orderConsultationService';
import { retryConsultationRead, consultationReadRetryDelay } from '@/lib/consultationReadRetry';

/** A cursor belongs to one authority, resource, revision and filter set. */
export function usePagedConsultation({ enabled, sector, kind, id, summary, missingOnly, filters, page, pageSize, setPage, refresh }) {
  const client = useQueryClient();
  const [cursors, setCursors] = useState({ scope: '', values: [null] });
  const [revisionNotice, setRevisionNotice] = useState('');
  const [blockedScope, setBlockedScope] = useState(null);
  const restarted = useRef(null);
  const [refreshBudget] = useState(() => 4000 + Math.floor(Math.random() * 200));
  const revisionIdentity = [sector?.accountId, sector?.id, sector?.generation, kind, id, summary?.revision];
  const revisionScope = JSON.stringify(revisionIdentity);
  const scope = JSON.stringify([...revisionIdentity, missingOnly, filters, pageSize]);
  const knownCursors = cursors.scope === scope ? cursors.values : [null];
  const after = knownCursors[page - 1];
  const canonicalTotals = filters.category === 'all' && filters.status === 'all'
    && !String(filters.measureSearch || '').trim() && !String(filters.descriptionSearch || '').trim()
    && !String(filters.search || '').trim();
  const includeTotals = page === 1 && !canonicalTotals;
  const seededPage = enabled && page === 1 && canonicalTotals && filters.population === 'original'
    && summary?.initial_missing === Boolean(missingOnly) && pageSize === (missingOnly ? 3 : 50)
    && summary?.initial_page?.revision === summary.revision ? summary.initial_page : undefined;
  const queryKey = ['order-consultation-page', scope, after];
  const revisionQuery = useQuery({
    queryKey: ['order-consultation-revision', sector?.accountId, sector?.id, sector?.generation, kind, id, summary?.revision],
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
    initialData: seededPage,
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
      values[page] = query.data.next_after;
      return { scope, values };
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
    setRevisionNotice('A composição mudou. A consulta foi reiniciada para conferir a nova revisão.');
    setPage(1);
    void refresh({ cancelRefetch: false });
  }, [enabled, revisionScope, query.error, revisionQuery.error, setPage, refresh]);
  const retry = async () => {
    const checked = await revisionQuery.refetch({ cancelRefetch: false });
    if (!checked.error) {
      const pageResult = await query.refetch({ cancelRefetch: false });
      if (!pageResult.error) {
        restarted.current = null;
        setBlockedScope(null);
      }
      if (pageResult.error?.revisionChanged) return refresh({ cancelRefetch: false });
      return pageResult;
    }
    return refresh({ cancelRefetch: false });
  };
  const first = client.getQueryData(['order-consultation-page', scope, null]);
  const readError = query.error || revisionQuery.error;
  const revisionBlocked = blockedScope === revisionScope || revisionQuery.error?.revisionChanged;
  const result = !revisionBlocked && query.data && String(query.data.revision) === String(summary?.revision) ? query.data : null;
  const population = filters.population === 'replacement' ? 'replacement' : 'original';
  const canonicalSummary = (missingOnly ? summary?.missing_summary_by_population : summary?.summary_by_population)?.[population];
  const totals = result?.filtered_records != null ? result : canonicalTotals && canonicalSummary
    ? { filtered_records: canonicalSummary.records, filtered_quantity: canonicalSummary.quantity } : first;
  const view = !summary?.found ? summary : canonicalSummary ? {
    ...summary, rows: result?.rows || [], summary: canonicalSummary, population, page, page_size: pageSize,
    filtered_records: totals?.filtered_records ?? 0, filtered_quantity: totals?.filtered_quantity ?? 0,
    page_pending: (!result || !totals) && !readError && !revisionBlocked,
    page_error: readError?.message || (revisionBlocked ? 'A composição mudou. Atualize a consulta.' : null),
  } : null;
  return { query, revisionQuery, view, revisionNotice, result, scope, retry };
}

