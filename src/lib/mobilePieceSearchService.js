import { parsePieceMeasureSearch } from './pieceMeasureSearch.mjs';
import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';

export const MOBILE_PIECE_SEARCH_PAGE_SIZE = 20;
export const MOBILE_PIECE_SEARCH_MAX_OFFSET = 300;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TEXT_FILTERS = new Set(['lot', 'order', 'traceability', 'machining', 'name', 'customer', 'environment', 'color', 'material']);
const NUMBER_FILTERS = new Set(['length', 'width', 'height', 'thickness']);
const MATCH_FIELDS = new Set(['piece_uid', 'traceability_code', 'piece_code', 'machining_side_a', 'machining_side_b', 'machining_code']);
const clean = value => typeof value === 'string' ? value.trim() : '';
const invalid = () => new Error('Confira os termos e os filtros da busca de peças.');

/** No retries or browser-side table scans: one bounded read for each explicit search/page. */
export async function searchMobilePieces({ query = '', filters = {}, limit = MOBILE_PIECE_SEARCH_PAGE_SIZE, offset = 0, sectorId } = {}, signal) {
  const scope = getWorkspaceContext();
  const guard = () => {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    const current = getWorkspaceContext();
    if (!scope?.id || !scope.accountId || scope.id !== sectorId || current?.id !== scope.id
      || current?.accountId !== scope.accountId || current?.generation !== scope.generation) throw workspaceError();
  };
  guard();
  if (typeof query !== 'string' || !filters || typeof filters !== 'object' || Array.isArray(filters)
    || !Number.isInteger(limit) || limit < 1 || limit > 30
    || !Number.isInteger(offset) || offset < 0 || offset > MOBILE_PIECE_SEARCH_MAX_OFFSET) throw invalid();
  const term = query.trim();
  if (term.length > 120 || (term && term.length < 3) || /[\u0000-\u001f\u007f]/.test(term)) throw invalid();
  const normalizedFilters = {};
  for (const [key, value] of Object.entries(filters)) {
    if (key !== 'measure_search' && !TEXT_FILTERS.has(key) && !NUMBER_FILTERS.has(key)) throw invalid();
    if (value === '' || value === null || value === undefined) continue;
    if (key === 'measure_search') {
      if (typeof value !== 'string') throw invalid();
      const parsed = parsePieceMeasureSearch(value);
      if (!parsed?.values.length) throw invalid();
      normalizedFilters[key] = parsed.normalized;
    } else if (TEXT_FILTERS.has(key)) {
      if (typeof value !== 'string' || !value.trim() || value.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(value)) throw invalid();
      normalizedFilters[key] = value.trim();
    } else {
      if (!['number', 'string'].includes(typeof value) || !/^\d+(?:[.,]\d+)?$/.test(String(value))) throw invalid();
      const number = Number(String(value).replace(',', '.'));
      if (!Number.isFinite(number) || number <= 0 || number > 100000) throw invalid();
      normalizedFilters[key] = number;
    }
  }
  if (!term && !Object.keys(normalizedFilters).length) throw invalid();
  const { data, error } = await supabase.rpc('search_mobile_pieces_v1', {
    p_query: term, p_filters: normalizedFilters, p_limit: limit, p_offset: offset,
  }).abortSignal(signal);
  guard();
  if (error) throw error;
  if (!data || typeof data !== 'object' || !Array.isArray(data.rows) || data.rows.length > limit
    || data.sector_id !== scope.id || typeof data.has_more !== 'boolean'
    || !['exact_identifier', 'candidates'].includes(data.match_kind)
    || (data.exact_piece_id !== null && !UUID.test(data.exact_piece_id))) throw new Error('Não foi possível confirmar o resultado da busca.');
  const seen = new Set();
  for (const row of data.rows) {
    if (!row || typeof row !== 'object' || !UUID.test(row.id) || seen.has(row.id)
      || ['lot_id', 'production_order_id', 'pcp_import_batch_id'].some(key => row[key] != null && !UUID.test(row[key]))
      || ['piece_uid', 'traceability_code', 'piece_name', 'description', 'piece_code', 'customer_name', 'order_number', 'general_lot_code',
        'environment', 'material', 'color', 'machining_side_a', 'machining_side_b', 'machining_code', 'status'].some(key => row[key] != null && typeof row[key] !== 'string')
      || ['length', 'width', 'height', 'thickness'].some(key => row[key] != null && (typeof row[key] !== 'number' || !Number.isFinite(row[key]) || row[key] < 0))
      || ['is_replacement', 'is_active'].some(key => row[key] != null && typeof row[key] !== 'boolean')
      || ['route_steps', 'completed_steps'].some(key => row[key] !== null && (!Array.isArray(row[key]) || row[key].some(step => step !== null && typeof step !== 'string')))
      || (row.matched_measure_orientation != null && !['registered', 'swapped_face'].includes(row.matched_measure_orientation))
      || !Array.isArray(row.matched_fields) || row.matched_fields.some(key => !MATCH_FIELDS.has(key))) throw new Error('Não foi possível confirmar as peças retornadas.');
    seen.add(row.id);
  }
  if (data.match_kind === 'exact_identifier') {
    const exact = data.rows.find(row => row.id === data.exact_piece_id);
    if (!exact || !exact.matched_fields.some(field => ['piece_uid', 'traceability_code'].includes(field)
      && [term, clean(normalizedFilters.traceability)].filter(Boolean).some(value => rowEquals(exact[field], value)))) {
      throw new Error('Não foi possível confirmar a identificação exata da peça.');
    }
  } else if (data.exact_piece_id !== null) throw new Error('A identificação da peça permanece ambígua.');
  return { ...data, sector_id: scope.id, sector_generation: scope.generation };
}

function rowEquals(value, input) {
  return typeof value === 'string' && value === input;
}


const OPTION_KINDS = new Set(['lot', 'order', 'color']);
const OPTION_LIMIT = 60;

/** Optional suggestions (existing lots, orders, colors). Failure never blocks free typing. */
export async function listMobilePieceFilterOptions({ kind, lot = '', order = '', sectorId } = {}, signal) {
  const scope = getWorkspaceContext();
  const guard = () => {
    if (signal?.aborted) throw new DOMException('Consulta cancelada.', 'AbortError');
    const current = getWorkspaceContext();
    if (!scope?.id || !scope.accountId || scope.id !== sectorId || current?.id !== scope.id
      || current?.accountId !== scope.accountId || current?.generation !== scope.generation) throw workspaceError();
  };
  guard();
  const lotText = clean(lot);
  const orderText = clean(order);
  if (!OPTION_KINDS.has(kind) || lotText.length > 80 || orderText.length > 80
    || /[\u0000-\u001f\u007f]/.test(lotText + orderText)) throw invalid();
  if (kind !== 'lot' && !lotText) return { kind, requires_lot: true, has_more: false, options: [] };
  const { data, error } = await supabase.rpc('list_mobile_piece_filter_options_v1', {
    p_kind: kind, p_lot: lotText || null, p_order: kind === 'color' && orderText ? orderText : null, p_limit: OPTION_LIMIT,
  }).abortSignal(signal);
  guard();
  if (error) throw error;
  if (!data || typeof data !== 'object' || data.sector_id !== scope.id || data.kind !== kind || !Array.isArray(data.options)
    || data.options.length > OPTION_LIMIT || typeof data.has_more !== 'boolean') throw new Error('Não foi possível confirmar as opções.');
  const options = [];
  const seen = new Set();
  for (const item of data.options) {
    if (!item || typeof item.value !== 'string' || !item.value.trim() || item.value.length > 80
      || (item.context != null && typeof item.context !== 'string')) throw new Error('Não foi possível confirmar as opções.');
    if (seen.has(item.value)) continue;
    seen.add(item.value);
    options.push({ value: item.value, context: item.context || '' });
  }
  return { kind, requires_lot: data.requires_lot === true, has_more: data.has_more, options };
}
