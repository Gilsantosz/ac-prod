import { supabase } from '@/lib/supabaseClient';
import { replacementSearchFilters } from '@/lib/replacementCanonicalService';
import { beginWorkspaceExport } from '@/lib/workspaceExportGuard';
import { replacementStatusMatchesTab, replacementTabStatuses, ACTIVE_REPLACEMENT_STATUSES, CLOSED_REPLACEMENT_STATUSES, replacementDelayCutoff } from '@/lib/replacementStatus.mjs';
import { replacementClosedPeriodFilter } from '@/lib/replacementPeriod.mjs';

const PAGE_SIZE = 1_000;
const MAX_ROWS = 100_000;

export async function fetchReplacementReportRows({ tab = 'active', status = 'all', priority = 'all', search = '', searchMode = 'all', delayedOnly = false, period = null } = {}) {
  if (status !== 'all' && !replacementStatusMatchesTab(status, tab)) throw new Error('O status selecionado não pertence à aba de reposições.');
  const snapshotAt = new Date().toISOString();
  const assertWorkspace = beginWorkspaceExport();
  const searchFilter = await replacementSearchFilters({ search, searchMode });
  if (searchFilter === null) return { rows: [], snapshotAt };
  const createQuery = () => {
    const term = String(search || '').trim();
    const base = term && ['name', 'all'].includes(searchMode)
      ? supabase.rpc('search_replacement_orders_by_name_v1', {
        p_search: term, p_include_other_fields: searchMode === 'all',
      }) : supabase.from('replacement_orders');
    let query = base.select('id, replacement_code, reason, defect_name, priority, status, lot_code, general_lot_code, order_number, customer_name, environment_name, origin_cell_name, rejection_stage, operator_name, approved_at, released_at, completed_at, cancelled_at, notes, created_at, updated_at')
      .lte('created_at', snapshotAt)
      .order('created_at', { ascending: false });
    if (status !== 'all') query = query.eq('status', status);
    else query = query.in('status', replacementTabStatuses(tab));
    if (delayedOnly) query = query.in('status', ACTIVE_REPLACEMENT_STATUSES).lt('created_at', replacementDelayCutoff(snapshotAt));
    if (priority !== 'all') query = query.eq('priority', priority);
    if (period && tab === 'completed') query = query.in('status', CLOSED_REPLACEMENT_STATUSES).or(replacementClosedPeriodFilter(period, searchFilter));
    else if (searchFilter) query = query.or(searchFilter);
    return query;
  };

  const rows = [];
  for (let offset = 0; offset <= MAX_ROWS; offset += PAGE_SIZE) {
    const { data, error } = await createQuery().range(offset, Math.min(offset + PAGE_SIZE - 1, MAX_ROWS));
    assertWorkspace();
    if (error) throw error;
    const page = data || [];
    if (offset === MAX_ROWS && page.length) {
      const limitError = new Error(`A exportação de reposições excedeu ${MAX_ROWS.toLocaleString('pt-BR')} registros. Reduza os filtros.`);
      limitError.code = 'REPLACEMENT_REPORT_ROW_LIMIT_EXCEEDED';
      throw limitError;
    }
    rows.push(...page);
    if (page.length < PAGE_SIZE) return { rows, snapshotAt };
  }
  return { rows, snapshotAt };
}
