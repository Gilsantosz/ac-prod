import { supabase } from '@/lib/supabaseClient';
import { beginWorkspaceExport } from './workspaceExportGuard';
import { ACTIVE_REPLACEMENT_STATUSES, CLOSED_REPLACEMENT_STATUSES, replacementDelayCutoff } from './replacementStatus.mjs';
import { replacementClosedPeriodFilter } from './replacementPeriod.mjs';

const literal = value => `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const likeLiteral = value => literal(`%${String(value).replace(/[\\%_]/g, '\\$&')}%`);

function mergeCanonicalContext(fallbackOrder, context) {
  if (!context?.order || !context?.original_piece) {
    throw new Error(`Contexto canônico incompleto para a reposição ${fallbackOrder?.replacement_code || fallbackOrder?.id || ''}.`);
  }

  const order = context.order;
  const originalPiece = context.original_piece;
  const replacementPiece = context.replacement_piece || null;

  if (String(order.original_piece_id) !== String(originalPiece.id)) {
    throw new Error(`Vínculo inconsistente entre a ordem ${order.replacement_code || order.id} e a peça reprovada.`);
  }

  return {
    ...fallbackOrder,
    ...order,
    original_piece: originalPiece,
    replacement_piece: replacementPiece,
    route_steps: context.route_steps || originalPiece.route_steps || [],
    resolved_client_lot: order.lot_code || originalPiece.lot_code || null,
    resolved_general_lot: order.general_lot_code || originalPiece.general_lot_code || null,
    canonical_barcode: context.barcode || originalPiece.traceability_code || originalPiece.piece_uid || null,
    canonical_integrity: context.integrity || null,
    pcp_order_load_code: context.pcp_order_load_code,
  };
}

async function fetchReplacementOrderContext(order, signal) {
  const query = supabase.rpc('get_replacement_order_context', {
    p_order_id: order.id,
  });
  const { data, error } = await (signal ? query.abortSignal(signal) : query);

  if (error) {
    throw new Error(
      `Não foi possível confirmar a peça reprovada da ordem ${order.replacement_code || order.id}: ${error.message}`,
    );
  }

  return mergeCanonicalContext(order, data);
}

export async function getCanonicalReplacementOrder(orderId) {
  if (!orderId) throw new Error('ID da ordem de reposição é obrigatório.');
  const assertWorkspace = beginWorkspaceExport();
  const result = await fetchReplacementOrderContext({ id: orderId });
  assertWorkspace();
  return result;
}

export async function replacementSearchFilters({ search = null, searchMode = 'all' } = {}, signal) {
  const assertWorkspace = beginWorkspaceExport();
  if (!['all', 'name', 'lot', 'order', 'barcode', 'machining'].includes(searchMode)) throw new Error('Tipo de busca inválido.');
  const term = String(search || '').trim();
  if (term.length > 80) throw new Error('Use até 80 caracteres na busca.');
  // Names and broad searches are filtered beside the orders before pagination.
  // A list of matching piece IDs would truncate common names or create huge URLs.
  if (term && ['name', 'all'].includes(searchMode)) return '';
  let pieceIds = [];
  if (term && ['all', 'barcode', 'machining'].includes(searchMode)) {
    const fields = searchMode === 'barcode' ? ['traceability_code', 'piece_uid'] : searchMode === 'machining' ? ['machining_side_a', 'machining_side_b'] : ['traceability_code', 'machining_side_a', 'machining_side_b'];
    const matches = await Promise.all(fields.map(async field => {
      let q = supabase.from('production_pieces').select('id');
      q = field.startsWith('machining_') ? q.ilike(field, term.replace(/[\\%_]/g, '\\$&')) : q.eq(field, term);
      q = q.limit(51);
      if (signal) q = q.abortSignal(signal);
      const { data, error } = await q;
      assertWorkspace();
      if (error) throw new Error('Não foi possível pesquisar os códigos da peça.');
      if (data?.length > 50) throw new Error('Este código corresponde a muitas peças. Refine a busca por lote ou pedido.');
      return data || [];
    }));
    pieceIds = [...new Set(matches.flat().map(p => p.id))];
    if (pieceIds.length > 50) throw new Error('Este código corresponde a muitas peças. Refine a busca por lote ou pedido.');
  }
  if (term) {
    const fields = searchMode === 'lot' ? ['general_lot_code','lot_code'] : searchMode === 'order' ? ['order_number']
      : searchMode === 'all' ? ['replacement_code','reason','lot_code','general_lot_code','order_number','customer_name'] : [];
    const filters = fields.map(field => `${field}.ilike.${likeLiteral(term)}`);
    if (['all','barcode'].includes(searchMode)) filters.push(`replacement_barcode.eq.${literal(term)}`);
    if (pieceIds.length) filters.push(`original_piece_id.in.(${pieceIds.join(',')})`, `replacement_piece_id.in.(${pieceIds.join(',')})`);
    if (!filters.length) return null;
    return filters.join(',');
  }
  return '';
}

export async function getCanonicalReplacementOrders({
  status = null,
  priority = null,
  cellId = null,
  lotCode = null,
  orderNumber = null,
  customerName = null,
  defectId = null,
  search = null,
  searchMode = 'all',
  statuses = null,
  delayedOnly = false,
  closedPeriod = null,
  signal,
  limit = 50,
  offset = 0,
} = {}) {
  if (status && status !== 'all' && statuses?.length && !statuses.includes(status)) {
    throw new Error('O status selecionado não pertence à aba de reposições.');
  }
  const assertWorkspace = beginWorkspaceExport();
  const searchFilter = await replacementSearchFilters({ search, searchMode }, signal);
  assertWorkspace();
  const term = String(search || '').trim();
  let query = term && ['name', 'all'].includes(searchMode)
    ? supabase.rpc('search_replacement_orders_by_name_v1', {
      p_search: term, p_include_other_fields: searchMode === 'all',
    }, { count: 'exact' })
    : supabase.from('replacement_orders').select('*', { count: 'exact' });

  if (status && status !== 'all') query = query.eq('status', status);
  else if (statuses?.length) query = query.in('status', statuses);
  if (delayedOnly) query = query.in('status', ACTIVE_REPLACEMENT_STATUSES).lt('created_at', replacementDelayCutoff());
  if (priority && priority !== 'all') query = query.eq('priority', priority);
  if (cellId) query = query.eq('origin_cell_id', cellId);
  if (lotCode) query = query.ilike('lot_code', `%${lotCode}%`);
  if (orderNumber) query = query.ilike('order_number', `%${orderNumber}%`);
  if (customerName) query = query.ilike('customer_name', `%${customerName}%`);
  if (defectId) query = query.eq('defect_id', defectId);
  if (searchFilter === null) return { orders: [], count: 0 };
  if (closedPeriod) query = query.in('status', CLOSED_REPLACEMENT_STATUSES).or(replacementClosedPeriodFilter(closedPeriod, searchFilter));
  else if (searchFilter) query = query.or(searchFilter);

  query = query.order('created_at', { ascending: false }).range(offset, offset + limit - 1);
  if (signal) query = query.abortSignal(signal);
  const { data, error, count } = await query;
  assertWorkspace();

  if (error) throw new Error(`Falha ao carregar ordens de reposição: ${error.message}`);

  const orders = new Array(data?.length || 0); let next = 0;
  // Bounded hydration avoids launching a separate RPC for every card at once.
  // Larger pages ("Todas" na Reposição) use a few more workers to stay usable.
  await Promise.all(Array.from({ length: Math.min(orders.length > 50 ? 8 : 4, orders.length) }, async () => {
    while (next < orders.length) {
      const index = next++;
      orders[index] = await fetchReplacementOrderContext(data[index], signal);
      assertWorkspace();
    }
  }));
  return { orders, count: Number(count || 0) };
}
