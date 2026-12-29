import { supabase } from '@/lib/supabaseClient';
import { attachPcpOrderLoadCodes } from './pcpOrderLoadService';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { buildPieceRouteProgress } from '@/lib/productionHistoryService';
import { CONSULTATION_EXCLUDED_STATUSES } from '@/lib/orderConsultationModel.mjs';
import { originalReworkCode, reworkCodePatterns } from '@/lib/pcpRework.mjs';

const PAGE_SIZE = 30;
const COLUMNS = 'id,piece_uid,traceability_code,piece_code,machining_code,machining_side_a,machining_side_b,machining_source,piece_name,description,lot_id,production_order_id,pcp_import_batch_id,general_lot_code,order_number,customer_name,status,current_stage,route_steps,completed_steps,is_blocked,block_reason,is_active,is_replacement,updated_at';
const clean = value => String(value ?? '').trim();
const escapeLike = value => value.replace(/[\\%_]/g, '\\$&');
const unique = rows => [...new Map(rows.map(row => [row.id, row])).values()];

/** Exact physical-code/program lookup. Never expands a piece match to its whole order. */
export async function searchTraceabilityPieces({ text, mode = 'piece', after = null, lotCode = '', orderCode = '' }, signal) {
  const scope = getWorkspaceContext(), term = clean(text);
  const searchMode = after?.mode || mode, cursor = typeof after === 'object' && after ? after.id : after;
  const assertCurrent = () => {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    const current = getWorkspaceContext();
    if (!scope?.id || current?.id !== scope.id || current?.generation !== scope.generation || current?.accountId !== scope.accountId) throw workspaceError();
  };
  assertCurrent();
  if (!term || term.length > 80 || !['piece', 'traceability', 'machining', 'legacy'].includes(searchMode)) throw new Error('Informe o código completo da peça ou da usinagem.');
  const read = async query => {
    assertCurrent();
    const response = await query.abortSignal(signal);
    assertCurrent();
    if (response.error) throw response.error;
    if (!Array.isArray(response.data)) throw new Error('Não foi possível confirmar a rastreabilidade. Atualize a consulta.');
    return response;
  };
  const exact = async field => {
    let query = supabase.from('active_traceability_pieces').select(COLUMNS).eq('is_active', true)
      .or(`status.is.null,status.not.in.(${CONSULTATION_EXCLUDED_STATUSES.join(',')})`);
    // A mesma etiqueta vale para a peça original e para a refeita (assistência ou complemento).
    const rework = field === 'traceability_code' ? reworkCodePatterns(term) : [];
    query = field.startsWith('machining_') ? query.ilike(field, escapeLike(term))
      : rework.length ? query.or([`${field}.eq."${term}"`, ...rework.map(pattern => `${field}.ilike."${pattern}"`)].join(',')) : query.eq(field, term);
    if (cursor) query = query.gt('id', cursor);
    const { data } = await read(query.order('id', { ascending: true }).limit(PAGE_SIZE + 1));
    // Retain exact identity even if an upstream implementation returns broader rows.
    return data.filter(row => row.is_active === true && !CONSULTATION_EXCLUDED_STATUSES.includes(clean(row.status).toLowerCase())
      && (field.startsWith('machining_') ? clean(row[field]).toLowerCase() === term.toLowerCase() : clean(row[field]) === term || (rework.length > 0 && originalReworkCode(row[field]) === term)))
      .map(row => ({ ...row, matched_by:field }));
  };
  let resolvedMode = searchMode, rows;
  if (['piece','traceability'].includes(searchMode)) rows = (await Promise.all(['traceability_code', 'piece_uid'].map(exact))).flat();
  // A physical identifier wins over a program with the same literal value.
  if (searchMode === 'machining' || (searchMode === 'piece' && !rows.length)) {
    resolvedMode = 'machining';
    rows = (await Promise.all(['machining_side_a', 'machining_side_b'].map(exact))).flat();
  } else if (searchMode !== 'legacy') resolvedMode = 'traceability';
  if (searchMode === 'legacy' || (searchMode !== 'traceability' && !rows.length)) {
    resolvedMode = 'legacy';
    rows = (await Promise.all(['piece_code','machining_code'].map(exact))).flat()
      .filter(row => mode !== 'machining' || (!clean(row.machining_side_a) && !clean(row.machining_side_b)));
  }
  const matched = unique(rows).sort((a, b) => a.id.localeCompare(b.id));
  const candidates = matched.slice(0, PAGE_SIZE);
  const related = async (table, columns, ids) => {
    const keys = [...new Set(ids.filter(Boolean))];
    if (!keys.length) return [];
    const { data } = await read(supabase.from(table).select(columns).in('id', keys).limit(PAGE_SIZE));
    return data.filter(row => keys.includes(row.id));
  };
  const lots = await related('production_lots', 'id,lot_code,order_number,production_order_id,order_id,pcp_import_batch_id,customer_name,general_lot_code', candidates.map(row => row.lot_id));
  const lotMap = new Map(lots.map(row => [row.id, row]));
  const [orders, batches] = await Promise.all([
    related('production_orders', 'id,order_number,order_code,customer_name', candidates.map(row => row.production_order_id || lotMap.get(row.lot_id)?.production_order_id || lotMap.get(row.lot_id)?.order_id)),
    related('promob_import_batches', 'id,general_lot_code', candidates.map(row => row.pcp_import_batch_id || lotMap.get(row.lot_id)?.pcp_import_batch_id)),
  ]);
  const orderMap = new Map(orders.map(row => [row.id, row])), batchMap = new Map(batches.map(row => [row.id, row]));
  const contextual = candidates.map(piece => {
    const lot = lotMap.get(piece.lot_id), order = orderMap.get(piece.production_order_id || lot?.production_order_id || lot?.order_id);
    const batch = batchMap.get(piece.pcp_import_batch_id || lot?.pcp_import_batch_id);
    return { ...piece, pcp_import_batch_id: piece.pcp_import_batch_id || lot?.pcp_import_batch_id, general_lot_code: piece.general_lot_code || batch?.general_lot_code || lot?.general_lot_code,
      order_number: piece.order_number || order?.order_number || order?.order_code || lot?.order_number || lot?.lot_code,
      customer_name: piece.customer_name || order?.customer_name || lot?.customer_name };
  }).filter(piece => (!clean(lotCode) || clean(piece.general_lot_code) === clean(lotCode))
    && (!clean(orderCode) || clean(piece.order_number) === clean(orderCode)));

  const ids = contextual.map(piece => piece.id), readings = [];
  if (ids.length) {
    let total;
    do {
      const response = await read(supabase.from('production_stage_readings')
        .select('id,piece_id,step_name,status,cell_name,shift,created_at', { count: 'exact' })
        .in('piece_id', ids).order('id', { ascending: true }).range(readings.length, readings.length + 499));
      if (total === undefined) total = response.count;
      if (!Number.isSafeInteger(total) || total < 0 || total > 10000 || (!response.data.length && readings.length < total)
        || response.data.some(row => !ids.includes(row.piece_id)) || readings.length + response.data.length > total) {
        throw new Error('Não foi possível confirmar todas as etapas destas peças. Refine a consulta.');
      }
      readings.push(...response.data.filter(row => ids.includes(row.piece_id)));
    } while (readings.length < total);
  }
  const piecesWithLoads = await attachPcpOrderLoadCodes(contextual, signal).catch(() => contextual);
  assertCurrent();
  return { pieces: piecesWithLoads.map(piece => {
    const ownReadings = readings.filter(row => row.piece_id === piece.id);
    return { ...piece, readings: ownReadings, route_progress: buildPieceRouteProgress({ id: piece.lot_id }, [piece], ownReadings) };
  }), has_more: matched.length > PAGE_SIZE, next_after: matched.length > PAGE_SIZE ? { id:candidates.at(-1).id, mode:resolvedMode } : null };
}
