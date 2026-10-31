import { expect, it, vi } from 'vitest';
import { matchQuery, QueryClient } from '@tanstack/react-query';
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
import { refreshAfterAdminBatchCompletion } from './adminBatchCompletionService';

it('invalida detalhes, histórico e projeções uma única vez por root sem reutilizar dados de outro escopo', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const roots = ['lot-events', 'lot-readings', 'trace-search', 'traceability-piece-search',
    'general-lot-tracking', 'lot-tracking-dashboard', 'lotIntegrityData', 'lotPiecesFull',
    'problematicPieces', 'outOfFlowReadings', 'integrityAuditLogs', 'replacement-orders',
    'replacement-kpis', 'replacement-piece-detail', 'replacements', 'dashboard-external-completion',
    'production', 'daily-summary-history', 'production-lots', 'productionLots', 'production-orders',
    'pcp-batches', 'pcp-history-images', 'pcp-v3', 'order-consultation'];
  for (const root of roots) client.setQueryData([root, 'same-admin', 'same-sector', 'history-or-detail'], { authoritative: true });
  client.setQueryData(['unrelated', 'same-sector'], { authoritative: true });
  const invalidate = vi.spyOn(client, 'invalidateQueries');
  expect(await refreshAfterAdminBatchCompletion(client)).toBe(true);
  for (const root of roots) {
    expect(client.getQueryState([root, 'same-admin', 'same-sector', 'history-or-detail']).isInvalidated).toBe(true);
    expect(invalidate.mock.calls.filter(([filter]) => matchQuery(filter, { queryKey: [root] }))).toHaveLength(1);
  }
  expect(client.getQueryState(['unrelated', 'same-sector']).isInvalidated).toBe(false);
  expect(invalidate.mock.calls.every(([filter]) => filter.refetchType === 'active')).toBe(true);
  client.clear();
});

