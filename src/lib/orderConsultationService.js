import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { KIND_LABELS, CONSULTATION_EXCLUDED_STATUSES, classifyConsultationPiece, consultationProgress, decorateConsultationPieces, isConsultationTarget } from './orderConsultationModel.mjs';
import { parsePieceMeasureSearch } from './pieceMeasureSearch.mjs';
import { pieceMachining, pieceMachiningText } from './pieceMachining.mjs';
import { isConsultationProductionClosed } from './orderConsultationLifecycle.mjs';
import { consultationIdentifierReads, invalidateConsultationIdentifierReads } from './consultationIdentifierReadCache';
import { getConsultationReadApi } from './consultationReadApi.mjs';
import { consultationViewRequestKey } from './orderConsultationViewRequest';
import { MOBILE_PIECE_SEARCH_MAX_OFFSET, searchMobilePieces } from './mobilePieceSearchService';
import { summarizeLotLoads } from './consultationLotLoads.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';
import { reworkCodeCandidates } from './pcpRework.mjs';

const LOT='id,lot_code,order_number,production_order_id,order_id,pcp_import_batch_id,general_lot_code,customer_name,created_at,detail_archived_at,status,current_status';
const ORDER='id,order_code,order_number,customer_order_number,system_order_number,customer_name,created_at';
const BATCH='id,general_lot_code,file_name,created_at,production_archived,production_closed_at,documented_missing_parts';
const PIECE='id,traceability_code,piece_code,original_piece_id,replacement_status,machining_code,machining_side_a,machining_side_b,machining_source,piece_name,description,material,color,length,width,thickness,height,quantity,lot_id,production_order_id,pcp_import_batch_id,is_active,is_rework,is_replacement,is_blocked,block_reason,status,current_stage,updated_at,route_steps,completed_steps,manual_joinery,manual_joinery_reason,requires_joinery,environment,environment_name,order_number,lot_code,general_lot_code,customer_name,module_name,grain_direction,edge_front,edge_back,edge_left,edge_right,sequence_number,total_in_lot,pcp_item:production_lot_items!production_pieces_legacy_production_lot_item_id_fkey(product_code)';
const MAX_ROWS=50000;
const READ_PAGE_SIZE=1000;
const escapeLike=value=>String(value).replace(/[\\%_]/g,'\\$&');
// .or() is raw PostgREST grammar. Quote literals, then let the client percent
// encode the URL; reserved commas/parentheses must stay inside the value.
const filterLiteral=value=>`"${String(value).replace(/\\/g,'\\\\').replace(/"/g,'\\"')}"`;
const loadOrderKey = (batch, order) => JSON.stringify([batch, order]);
const loadOrderPairs = assignments => assignments.map(row =>
  `and(pcp_import_batch_id.eq.${filterLiteral(row.batch_id)},order_number.eq.${filterLiteral(row.order_number)})`).join(',');
const searchLoadAssignments = (code, count = true) => supabase.from('pcp_order_load_assignments')
  .select('batch_id,order_number,load_code', { count: count ? 'exact' : undefined })
  .ilike('load_code', escapeLike(code)).order('batch_id').order('order_number');
const searches = consultationIdentifierReads;
export const clearOrderConsultationSearchCache = invalidateConsultationIdentifierReads;

// V2 read contracts are opt-in at the screen. Exports and old frontends keep V1.
const pagedKinds = new Set(['general_lot', 'lot', 'order']);
function pagedTarget(kind, id) {
  if (!pagedKinds.has(kind) || !isConsultationTarget(kind, id)) throw new Error('Selecione um lote ou pedido válido.');
}
function pagingFilters(filters = {}) {
  const measure = parsePieceMeasureSearch(filters.measureSearch || '');
  if (!measure) throw Object.assign(new Error('Confira as medidas pesquisadas.'), { code: 'CONSULTATION_MEASURE_INVALID' });
  return {
    category: filters.category || 'all', status: filters.status || 'all', population: filters.population || 'original',
    descriptionSearch: String(filters.descriptionSearch || ''), search: String(filters.search || ''),
    ...(filters.routeMode ? { routeMode: filters.routeMode } : {}),
    measure: { completed: measure.completed, prefix: measure.prefix },
  };
}
async function pagedRead(operation, args, sectorId, signal) {
  const scope = getWorkspaceContext();
  guard(sectorId, signal);
  const name = getConsultationReadApi(import.meta.env?.VITE_CONSULTATION_CACHE_V3 === 'true' ? 'cached-v3' : 'paged-v2')[operation];
  const { data, error } = await supabase.rpc(name, args).abortSignal(signal);
  guard(sectorId, signal);
  const current = getWorkspaceContext();
  if (scope?.accountId !== current?.accountId || scope?.generation !== current?.generation) throw new Error('O setor ou a conta mudou. Faça uma nova consulta.');
  if (error) {
    if (error.code === '40001' && String(error.message).includes('CONSULTATION_REVISION_CHANGED')) {
      throw Object.assign(new Error('Os dados mudaram. A leitura será reiniciada a partir de uma nova revisão.'), { code: '40001', revisionChanged: true });
    }
    throw Object.assign(new Error(error.code === '42501' ? 'Acesso não autorizado. Valide o setor novamente.'
      : error.code === 'PGRST202' ? 'A consulta paginada ainda não está disponível neste ambiente.'
      : 'Não foi possível atualizar a consulta. Confira a conexão e tente novamente.'), { code: error.code });
  }
  if (!data || data.version !== 2 || data.sector_id !== sectorId || typeof data.found !== 'boolean'
    || data.found && (typeof data.revision !== 'string' || !data.revision)) throw new Error('O servidor não confirmou a revisão da consulta.');
  return data;
}
const isCount = value => Number.isSafeInteger(value) && value >= 0;
function validatePopulationSummaries(value) {
  if (!value || !['original', 'replacement'].every(key => {
    const s = value[key];
    return s && isCount(s.records) && Number.isFinite(s.quantity) && s.quantity >= 0
      && Number.isFinite(s.original_quantity) && Number.isFinite(s.replacement_quantity)
      && isCount(s.review_records) && isCount(s.invalid_quantity_records) && s.categories && typeof s.categories === 'object';
  })) throw new Error('O servidor não confirmou os totais globais da consulta.');
}
function validatePage(data, revision, size, includeTotals) {
  if (!data.found || data.revision !== revision || !Array.isArray(data.rows) || data.rows.length > size
    || typeof data.has_more !== 'boolean' || data.has_more && !data.next_after
    || new Set(data.rows.map(row => row.id)).size !== data.rows.length
    || includeTotals && (!isCount(data.filtered_records) || data.filtered_records < data.rows.length
      || !Number.isFinite(data.filtered_quantity) || data.filtered_quantity < 0)) {
    throw new Error('O servidor não confirmou a página e os totais da consulta.');
  }
}
function decoratePagedRows(rows, routeMode) {
  const physical = new Map(decorateConsultationPieces(rows.filter(row => !row.is_documented_missing)).map(row => [row.id, row]));
  return rows.map(row => {
    if (!row.is_documented_missing) {
      const result = physical.get(row.id);
      if (!result) throw new Error('A página contém uma peça indisponível para consulta.');
      return routeMode ? { ...result, progress: consultationProgress(result, { routeMode }) } : result;
    }
    if (!isConsultationTarget('piece', row.source_import_id) || !isCount(row.source_row) || row.source_row < 1
      || !isCount(row.source_quantity) || row.source_quantity < 1 || row.source_quantity > 20000
      || !Array.isArray(row.physical_piece_ids) || !Array.isArray(row.physical_root_piece_ids)
      || row.physical_piece_ids.length > 200 || row.physical_root_piece_ids.length > 200) throw new Error('O servidor não confirmou a origem do faltante documentado.');
    const classification = classifyConsultationPiece(row);
    return { ...row, classification, counted_quantity: row.source_quantity, needs_review: classification.needs_review,
      physical_progress: row.physical_identity_available ? consultationProgress(row) : undefined,
      progress: { state: 'pending', required_steps: [], pending_steps: [], source: 'official_missing_csv' } };
  });
}
function normalizedPagedSummary(result, { kind, id, source }, sectorId, signal) {
  if (!result.found) return result;
  const c = result.context;
  if (!c || c.kind !== kind || c.id !== id || c.record?.id !== id
    || !['lots', 'orders', 'batches'].every(key => Array.isArray(c[key]))) throw new Error('O servidor não confirmou os vínculos da consulta.');
  validatePopulationSummaries(result.summary_by_population);
  if (result.missing_summary_by_population !== null) validatePopulationSummaries(result.missing_summary_by_population);
  if (result.official_import && (!isConsultationTarget('piece', result.official_import.id)
    || result.official_import.state !== 'completed' || !isCount(result.official_import.source_item_count)
    || !isCount(result.official_import.source_quantity_total))) throw new Error('O servidor não confirmou a origem oficial dos faltantes.');
  const snapshot = consultationSnapshot({ kind, id, source, record: c.record, lots: c.lots, orders: c.orders, batches: c.batches, pieces: [], asOf: result.as_of }, sectorId, signal);
  return { ...result, ...snapshot, revision: result.revision };
}
export async function loadOrderConsultationSummary({ kind, id, source }, sectorId, signal) {
  pagedTarget(kind, id);
  const result = await pagedRead('summary', { p_kind: kind, p_target_id: id }, sectorId, signal);
  return normalizedPagedSummary(result, { kind, id, source }, sectorId, signal);
}
/** Default original/all initial state, one statement and one authorized feature
 * scan for the physical view. Filtered cursors continue using normal loaders. */
export async function loadOrderConsultationInitial({ kind, id, source, view }, sectorId, signal) {
  pagedTarget(kind, id);
  if (view && import.meta.env?.VITE_CONSULTATION_CACHE_V3 !== 'true') {
    const { filters = {}, missingOnly = false, after = null, pageSize = 50 } = view;
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100
      || missingOnly && kind !== 'general_lot'
      || after && !(missingOnly ? /^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$/.test(after) : isConsultationTarget('piece', after))) {
      throw new Error('Página de consulta inválida. Atualize a leitura.');
    }
    const result = await pagedRead('view', {
      p_kind: kind, p_target_id: id, p_filters: pagingFilters(filters),
      p_missing: Boolean(missingOnly), p_after: after, p_limit: pageSize,
    }, sectorId, signal);
    const summary = normalizedPagedSummary(result, { kind, id, source }, sectorId, signal);
    if (!summary.found) return { ...summary, initial_page: null, initial_missing: false };
    const page = result.initial_page;
    if (missingOnly && (!summary.official_import || summary.missing_access_denied)
      && result.initial_missing === false && page === null) return summary;
    if (result.initial_missing !== Boolean(missingOnly) || page?.version !== 2 || page.sector_id !== sectorId) {
      throw new Error('O servidor não confirmou a página inicial da consulta.');
    }
    validatePage(page, result.revision, pageSize, true);
    if (page.next_after && !(missingOnly ? /^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$/.test(page.next_after) : isConsultationTarget('piece', page.next_after))) {
      throw new Error('O servidor não confirmou o cursor da consulta.');
    }
    return { ...summary, initial_page: { ...page, rows: decoratePagedRows(page.rows, filters.routeMode) },
      initial_request_key: consultationViewRequestKey(view) };
  }
  const result = await pagedRead('initial', {
    p_kind: kind, p_target_id: id, p_limit: 50, p_missing_limit: 3,
  }, sectorId, signal);
  if (typeof result.initial_missing !== 'boolean' || !result.found && (result.initial_page !== null || result.initial_missing)) {
    throw new Error('O servidor não confirmou a página inicial da consulta.');
  }
  const summary = normalizedPagedSummary(result, { kind, id, source }, sectorId, signal);
  if (!summary.found) return { ...summary, initial_page: null, initial_missing: false };
  const expectedMissing = kind === 'general_lot' && Boolean(summary.official_import)
    && !summary.missing_access_denied && summary.missing_summary_by_population !== null;
  const page = result.initial_page, size = result.initial_missing ? 3 : 50;
  if (result.initial_missing !== expectedMissing || !page || page.version !== 2 || page.sector_id !== sectorId) {
    throw new Error('O servidor não confirmou a página inicial da consulta.');
  }
  validatePage(page, result.revision, size, true);
  if (page.next_after && !(result.initial_missing
    ? /^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$/.test(page.next_after)
    : isConsultationTarget('piece', page.next_after))) throw new Error('O servidor não confirmou o cursor da consulta.');
  const totals = (result.initial_missing ? summary.missing_summary_by_population : summary.summary_by_population).original;
  if (page.filtered_records !== totals.records || page.filtered_quantity !== totals.quantity) {
    throw new Error('O servidor não confirmou os totais da página inicial.');
  }
  return { ...summary, initial_page: { ...page, rows: decoratePagedRows(page.rows) }, initial_missing: result.initial_missing };
}
export async function loadOrderConsultationPage({ kind, id, revision, after = null, pageSize = 50, filters = {}, includeTotals = true }, sectorId, signal) {
  pagedTarget(kind, id);
  if (typeof revision !== 'string' || !revision || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100
    || after && !isConsultationTarget('piece', after)) throw new Error('Página de consulta inválida. Atualize a leitura.');
  const data = await pagedRead('pieces', {
    p_kind: kind, p_target_id: id, p_revision: revision, p_after: after,
    p_limit: pageSize, p_filters: pagingFilters(filters), p_include_totals: includeTotals,
  }, sectorId, signal);
  validatePage(data, revision, pageSize, includeTotals);
  if (data.next_after && !isConsultationTarget('piece', data.next_after)) throw new Error('O servidor não confirmou o cursor da consulta.');
  return { ...data, rows: decoratePagedRows(data.rows, filters.routeMode) };
}
export async function loadOrderConsultationMissingPage({ id, revision, after = null, pageSize = 50, filters = {}, includeTotals = true }, sectorId, signal) {
  pagedTarget('general_lot', id);
  if (typeof revision !== 'string' || !revision || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100
    || after && !/^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$/.test(after)) throw new Error('Página de faltantes inválida. Atualize a leitura.');
  const data = await pagedRead('missing', {
    p_batch_id: id, p_revision: revision, p_after: after,
    p_limit: pageSize, p_filters: pagingFilters(filters), p_include_totals: includeTotals,
  }, sectorId, signal);
  validatePage(data, revision, pageSize, includeTotals);
  if (data.next_after && !/^(source:[0-9]{10}|replacement:[0-9a-f-]{36})$/.test(data.next_after)) throw new Error('O servidor não confirmou o cursor dos faltantes.');
  return { ...data, rows: decoratePagedRows(data.rows) };
}
export async function assertOrderConsultationRevision({ kind, id, revision }, sectorId, signal) {
  pagedTarget(kind, id);
  const current = await pagedRead('revision', { p_kind: kind, p_target_id: id }, sectorId, signal);
  if (!current.found || current.revision !== revision) throw Object.assign(new Error('Os dados mudaram durante a preparação. Atualize a consulta e tente novamente.'), { code: '40001', revisionChanged: true });
  return current;
}

function guard(sectorId,signal) {
  if (signal?.aborted) throw new DOMException('Consulta cancelada.','AbortError');
  if (!sectorId || getWorkspaceContext()?.id!==sectorId) throw new Error('O setor mudou. Faça uma nova consulta.');
}
async function authorize(sectorId, signal) {
  guard(sectorId, signal);
  const { data, error } = await supabase.rpc('can_view_order_consultation').abortSignal(signal);
  guard(sectorId, signal);
  if (error) throw Object.assign(new Error('Não foi possível validar a permissão de consulta. Tente novamente.'), { code: error.code });
  if (data !== true) throw new Error('Acesso não autorizado à Consulta de Lotes e Pedidos.');
}
async function read(query,sectorId,signal) {
  guard(sectorId,signal);
  const result=await query.abortSignal(signal);
  guard(sectorId,signal);
  if (result.error) {
    if (result.error.code==='42501') throw Object.assign(new Error('Acesso não autorizado. Valide o setor novamente.'), { code: result.error.code });
    throw Object.assign(new Error('Não foi possível atualizar a consulta. Confira a conexão e tente novamente.'), { code: result.error.code });
  }
  return result;
}
const unique=rows=>[...new Map(rows.map(row=>[row.id,row])).values()];
async function readAll(table,columns,apply,sectorId,signal) {
  const rows=[];let after=null,expected=null;
  for (;;) {
    let q=apply(supabase.from(table).select(columns,{count:after ? undefined : 'exact'})).order('id',{ascending:true}).limit(READ_PAGE_SIZE);
    if (after) q=q.gt('id',after);
    const {data,count}=await read(q,sectorId,signal);
    if (!after) expected=count;
    if (!Array.isArray(data) || expected===null) throw new Error('Não foi possível confirmar a leitura completa. Tente atualizar.');
    rows.push(...data);
    if (rows.length>MAX_ROWS) throw new Error('Consulta muito grande. Selecione um pedido ou lote menor. Nenhum total parcial foi exibido.');
    if (data.length<READ_PAGE_SIZE) break;
    after=data[data.length-1].id;
  }
  const {count}=await read(apply(supabase.from(table).select('id',{count:'exact',head:true})),sectorId,signal);
  if (rows.length!==expected || rows.length!==count) throw new Error('Os dados mudaram durante a leitura. Atualize para conferir novamente.');
  return rows;
}
async function readIds(table,columns,ids,sectorId,signal) {
  const keys=[...new Set(ids.filter(Boolean))];const out=[];
  // Parent IDs are bounded and unique. A primary-key IN query cannot return
  // more rows than its keys; no full-table counts or extra HEAD are needed.
  for(let i=0;i<keys.length;i+=100) {
    const batch=keys.slice(i,i+100);
    const {data}=await read(supabase.from(table).select(columns).in('id',batch).order('id',{ascending:true}).limit(batch.length+1),sectorId,signal);
    if (!Array.isArray(data) || data.length>batch.length || data.some(row=>!batch.includes(row.id))) throw new Error('Não foi possível confirmar os vínculos da consulta. Atualize novamente.');
    out.push(...data);
  }
  return unique(out);
}
// Cards load only valid, authorized PCP import headers. Standalone order lots
// remain available through manual search, never through this quick catalogue.
// Piece compositions and label sources
// remain behind loadOrderConsultation, called only after a user chooses a card.
export const ONGOING_LOTS_PAGE_SIZE = 12;
export async function listOngoingConsultationLots({ after = null } = {}, sectorId, signal) {
  guard(sectorId, signal);
  const generation = getWorkspaceContext()?.generation;
  if (after && (after.kind !== 'general_lot' || !isConsultationTarget(after.kind, after.id)
    || typeof after.created_at !== 'string' || !Number.isFinite(Date.parse(after.created_at)))) {
    throw new Error('Página de lotes inválida. Atualize a lista.');
  }
  await authorize(sectorId, signal);
  const { data } = await read(supabase.rpc('list_order_consultation_lots_v1', {
    p_limit: ONGOING_LOTS_PAGE_SIZE + 1,
    p_after_created_at: after?.created_at || null,
    p_after_id: after?.id || null,
    p_after_kind: after?.kind || null,
  }), sectorId, signal);
  if (getWorkspaceContext()?.generation !== generation) throw new Error('O setor mudou. Faça uma nova consulta.');
  if (!Array.isArray(data) || data.length > ONGOING_LOTS_PAGE_SIZE + 1 || data.some(row =>
    !row || typeof row !== 'object' || row.kind !== 'general_lot' || !isConsultationTarget(row.kind, row.id)
    || typeof row.created_at !== 'string' || !Number.isFinite(Date.parse(row.created_at))
    || typeof row.code !== 'string' || !row.code.trim()
    || (row.context !== null && typeof row.context !== 'string'))) {
    throw new Error('Não foi possível confirmar a lista de lotes. Tente atualizar.');
  }
  const options = data.slice(0, ONGOING_LOTS_PAGE_SIZE).map(row => ({
    kind: row.kind, id: row.id, code: row.code,
    label: 'Lote',
    context: row.context, created_at: row.created_at,
  }));
  const last = options.at(-1);
  const hasMore = data.length > ONGOING_LOTS_PAGE_SIZE;
  return { sector_id: sectorId, sector_generation: generation, options, has_more: hasMore,
    next_after: hasMore ? { created_at: last.created_at, id: last.id, kind: last.kind } : null };
}

/** Progresso dos lotes da página de "Lotes em andamento" (mesmos totais da Integridade do lote). */
export async function loadConsultationLotProgress(ids,sectorId,signal) {
  guard(sectorId,signal);
  const rows=await readIds('promob_import_batches','id,total_parts,completed_parts,pending_parts,progress_percent,documented_missing_parts,production_archived,production_completed_at',ids,sectorId,signal);
  return Object.fromEntries(rows.map(row=>[row.id,row]));
}

/** Cargas fechadas por lote (planilha de cargas do PCP) para os cards de "Lotes em andamento". */
export async function loadConsultationLotLoads(ids, sectorId, signal) {
  guard(sectorId, signal);
  const generation = getWorkspaceContext()?.generation;
  const keys = [...new Set(ids || [])];
  if (!keys.length || keys.length > 31 || keys.some(key => !isConsultationTarget('general_lot', key))) {
    throw new Error('Lotes inválidos para consultar as cargas. Atualize os lotes.');
  }
  const { data } = await read(supabase.rpc('get_consultation_lot_loads_v1', { p_batch_ids: keys }), sectorId, signal);
  if (getWorkspaceContext()?.generation !== generation) throw new Error('O setor mudou. Faça uma nova consulta.');
  return summarizeLotLoads(data, keys);
}

export async function searchOrderConsultation(request,sectorId,signal) {
  const scope=getWorkspaceContext();
  const check=()=>{
    guard(sectorId,signal);
    const current=getWorkspaceContext();
    if(current?.accountId!==scope?.accountId || current?.generation!==scope?.generation) throw new Error('O setor mudou. Faça uma nova consulta.');
  };
  check();
  // Legacy callers without an account/generation never share cached reads.
  if (!scope?.accountId || !Number.isSafeInteger(scope.generation)) return performSearch(request,sectorId,signal);
  const key=JSON.stringify([scope.accountId,sectorId,scope.generation,request.mode,String(request.text||'').trim(),request.after||null,request.authorizationRevision||null]);
  // Integer attempts are explicit manual submissions/retries. Navigation and
  // assistant requests can reuse the same short, scoped identifier read.
  if(Number.isSafeInteger(request.attempt))searches.delete(key);
  let entry=searches.get(key);
  if(entry?.settled && entry.expires<Date.now()) { searches.delete(key);entry=null; }
  if(!entry) {
    const controller=new AbortController();
    entry={controller,waiters:0,settled:false};
    if(searches.size>=24)searches.delete(searches.keys().next().value);
    searches.set(key,entry);
    const pending=entry;
    entry.promise=Promise.resolve().then(()=>performSearch(request,sectorId,controller.signal)).then(result=>{
      pending.settled=true;pending.expires=Date.now()+10_000;return result;
    },error=>{if(searches.get(key)===pending)searches.delete(key);throw error;});
  }
  const pending=entry;
  return new Promise((resolve,reject)=>{
    let active=true;pending.waiters+=1;
    const finish=callback=>{
      if(!active)return;active=false;signal?.removeEventListener('abort',abort);pending.waiters-=1;
      if(!pending.settled && pending.waiters===0){pending.controller.abort();if(searches.get(key)===pending)searches.delete(key);}
      callback();
    };
    const abort=()=>finish(()=>reject(new DOMException('Consulta cancelada.','AbortError')));
    signal?.addEventListener('abort',abort,{once:true});
    pending.promise.then(result=>finish(()=>{try{check();resolve(result);}catch(error){reject(error);}}),error=>finish(()=>reject(error)));
    if(signal?.aborted)abort();
  });
}

const PIECE_SEARCH_PAGE_SIZE = 20;
async function performSearch({mode,text,after},sectorId,signal) {
  const term=String(text||'').trim();
  if (!['lot','order','barcode','load','piece'].includes(mode) || !term || term.length>80 || /[\u0000-\u001f\u007f]/.test(term)) throw new Error('Confira o número e o tipo da busca.');
  if (mode === 'load' && !isConsultationTarget('load', term)) throw new Error('Confira o código completo da carga.');
  const measure = mode === 'piece' ? parsePieceMeasureSearch(term) : null;
  if (mode === 'piece' && !measure?.values.length && term.length < 3) throw new Error('Digite ao menos 3 caracteres ou as medidas da peça, por exemplo 450x96x15.');
  if (after != null && (['load', 'piece'].includes(mode) ? !Number.isSafeInteger(after) || after < 1 : !isConsultationTarget('piece', after))) {
    throw new Error('Página de busca inválida. Faça uma nova consulta.');
  }
  await authorize(sectorId,signal);
  let options=[];const like=`%${escapeLike(term)}%`;
  const query=async(table,columns,field)=>{
    const {data}=await read(supabase.from(table).select(columns).ilike(field,like).order('created_at',{ascending:false}).limit(31),sectorId,signal);
    return data || [];
  };
  if (mode==='lot') {
    const [batches,lots]=await Promise.all([query('promob_import_batches',BATCH,'general_lot_code'),query('production_lots',LOT,'lot_code')]);
    options=[...batches.map(b=>({kind:'general_lot',id:b.id,code:b.general_lot_code,label:KIND_LABELS.general_lot,context:b.file_name,created_at:b.created_at})),
      ...lots.map(l=>({kind:'lot',id:l.id,code:l.lot_code,label:'Lote do pedido',context:l.order_number,created_at:l.created_at}))];
  } else if (mode === 'load') {
    const offset = after ?? 0, pageSize = 20;
    const { data: assignments } = await read(searchLoadAssignments(term, false).range(offset, offset + pageSize), sectorId, signal);
    if (!assignments?.length) return { sector_id: sectorId, options: [], has_more: false };
    const page = assignments.slice(0, pageSize);
    const codes = new Map(page.map(row => [loadOrderKey(row.batch_id, row.order_number), row.load_code]));
    const pairs = loadOrderPairs(page);
    const lots = await readAll('production_lots', LOT, query => query.or(pairs), sectorId, signal);
    options = lots.flatMap(lot => {
      const code = codes.get(loadOrderKey(lot.pcp_import_batch_id, lot.order_number));
      return code ? [{ kind: 'lot', id: lot.id, code, label: 'Carga', created_at: lot.created_at,
        context: [lot.order_number && `Pedido ${lot.order_number}`, lot.general_lot_code && `Lote ${lot.general_lot_code}`, lot.customer_name].filter(Boolean).join(' · ') }] : [];
    });
    const has_more = assignments.length > pageSize;
    return { sector_id: sectorId, options, has_more, ...(has_more ? { next_after: offset + pageSize } : {}) };
  } else if (mode === 'piece') {
    // Same server search as the mobile consultation: measures, description,
    // codes, lot and order, across every lot of the sector, closed ones included.
    const offset = after ?? 0, pageSize = PIECE_SEARCH_PAGE_SIZE;
    let result;
    try {
      result = await searchMobilePieces({ query: measure?.values.length ? '' : term,
        filters: measure?.values.length ? { measure_search: term } : {}, limit: pageSize, offset, sectorId }, signal);
    } catch (error) {
      if (error?.name === 'AbortError' || !error?.code) throw error;
      throw Object.assign(new Error(error.code === '42501' ? 'Acesso não autorizado. Valide o setor novamente.'
        : 'Não foi possível buscar as peças. Confira a conexão e tente novamente.'), { code: error.code });
    }
    // The shared search also returns inactive, cancelled and replaced revisions.
    // Offer only pieces the consultation can open (same rule as its loader).
    const openable = new Set(decorateConsultationPieces(result.rows).map(row => row.id));
    options = result.rows.filter(row => openable.has(row.id)).map(row => {
      const machining = pieceMachiningText(row);
      const measures = [row.length, row.width, row.thickness].filter(value => Number(value) > 0).join(' x ');
      const physical = physicalTraceabilityCode(row);
      return { kind: 'piece', id: row.id, code: physical || machining || row.piece_name || 'Peça',
        traceability_code: physical || null, label: 'Peça', is_replacement: row.is_replacement === true,
        context: [row.piece_name || row.description, measures && `${measures} mm`, row.order_number && `Pedido ${row.order_number}`,
          row.general_lot_code && `Lote ${row.general_lot_code}`, machining && `Usinagem ${machining}`, row.is_replacement && 'Reposição'].filter(Boolean).join(' · ') };
    });
    const next = offset + pageSize;
    const has_more = result.has_more && next <= MOBILE_PIECE_SEARCH_MAX_OFFSET;
    return { sector_id: sectorId, options, has_more, ...(has_more ? { next_after: next } : {}) };
  } else if (mode==='order') {
    const expression=['order_code','order_number','customer_order_number','system_order_number'].map(field=>`${field}.ilike.${filterLiteral(like)}`).join(',');
    // Keep older exact primary numbers visible even if many newer aliases
    // contain that number. Two bounded reads replace four full alias reads.
    const exact=['order_number','order_code'].map(field=>`${field}.eq.${filterLiteral(term)}`).join(',');
    const results=await Promise.all([exact,expression].map(filters=>read(supabase.from('production_orders').select(ORDER).or(filters).order('created_at',{ascending:false}).limit(31),sectorId,signal)));
    options=unique(results.flatMap(result=>result.data||[])).map(o=>({kind:'order',id:o.id,code:o.order_number||o.order_code,label:'Pedido',context:o.customer_name,created_at:o.created_at}));
  } else {
    // A mesma etiqueta vale para a peça original e para a refeita (assistência ou complemento).
    const rework=reworkCodeCandidates(term);
    const expression=['traceability_code','machining_side_a','machining_side_b','piece_code'].map(field=>
      `${field}.${field.startsWith('machining_')?'ilike':'eq'}.${filterLiteral(field.startsWith('machining_')?escapeLike(term):term)}`)
      .concat(rework.length ? `traceability_code.in.(${rework.map(filterLiteral).join(',')})` : []).join(',');
    let q=supabase.from('production_pieces').select(PIECE).eq('is_active',true)
      .or(`status.is.null,status.not.in.(${CONSULTATION_EXCLUDED_STATUSES.join(',')})`).or(expression);
    if(after)q=q.gt('id',after);
    const {data:matches}=await read(q.order('id',{ascending:true}).limit(31),sectorId,signal);
    const pieces=decorateConsultationPieces(matches||[]).sort((a,b)=>a.id.localeCompare(b.id));
    const lots=await readIds('production_lots',LOT,pieces.filter(p=>!p.production_order_id && !p.order_number).map(p=>p.lot_id),sectorId,signal);
    const lotMap=new Map(lots.map(l=>[l.id,l]));
    const orders=await readIds('production_orders',ORDER,pieces.filter(p=>!p.order_number).map(p=>p.production_order_id||lotMap.get(p.lot_id)?.production_order_id||lotMap.get(p.lot_id)?.order_id),sectorId,signal);
    const orderMap=new Map(orders.map(o=>[o.id,o]));
    options=pieces.map(p=>{
      const lot=lotMap.get(p.lot_id),order=orderMap.get(p.production_order_id||lot?.production_order_id||lot?.order_id);
      const machining=pieceMachiningText(p);
      const orderNumber=p.order_number||order?.order_number||order?.order_code||lot?.order_number;
      return {kind:'piece',id:p.id,code:p.traceability_code||machining,traceability_code:p.traceability_code||null,label:'Peça',
        context:[p.piece_name,orderNumber && `Pedido ${orderNumber}`,machining && `Usinagem ${machining}`,p.is_replacement && 'Reposição'].filter(Boolean).join(' · '),
        is_replacement:p.is_replacement};
    });
  }
  if(mode!=='barcode') options.sort((a,b)=>Number(b.code===term)-Number(a.code===term) || String(b.created_at).localeCompare(String(a.created_at)) || a.id.localeCompare(b.id));
  return {sector_id:sectorId,has_more:options.length>30,options:options.slice(0,30),
    ...(mode==='barcode' && options.length>30 ? {next_after:options[29].id} : {})};
}
async function readLoadMembership(code, sectorId, signal) {
  const members = new Map();
  let expected;
  for (let offset = 0; ; offset += READ_PAGE_SIZE) {
    const { data, count } = await read(searchLoadAssignments(code).range(offset, offset + READ_PAGE_SIZE - 1), sectorId, signal);
    expected ??= count;
    if (!Array.isArray(data) || !isCount(expected) || count !== expected || expected > MAX_ROWS) {
      throw new Error('Não foi possível confirmar todos os pedidos da carga. Atualize a consulta.');
    }
    for (const row of data) {
      const key = loadOrderKey(row.batch_id, row.order_number);
      if (members.has(key)) throw new Error('Os pedidos da carga mudaram. Atualize a consulta.');
      members.set(key, row);
    }
    if (members.size === expected) return members;
    if (data.length < READ_PAGE_SIZE || members.size > expected) {
      throw new Error('Os pedidos da carga mudaram. Atualize a consulta.');
    }
  }
}

async function loadConsolidatedConsultation(id, sectorId, signal) {
  const scope = getWorkspaceContext();
  const assertScope = () => {
    guard(sectorId, signal);
    const current = getWorkspaceContext();
    if (scope?.accountId !== current?.accountId || scope?.generation !== current?.generation) {
      throw new Error('O setor ou a conta mudou. Faça uma nova consulta.');
    }
  };
  await authorize(sectorId, signal);
  const members = await readLoadMembership(id, sectorId, signal);
  assertScope();
  if (!members.size) return { found: false, sector_id: sectorId };

  const assignments = [...members.values()];
  const lots = [];
  for (let offset = 0; offset < assignments.length; offset += 20) {
    const pairs = loadOrderPairs(assignments.slice(offset, offset + 20));
    lots.push(...await readAll('production_lots', LOT, q => q.or(pairs), sectorId, signal));
    if (lots.length > MAX_ROWS) throw new Error('Carga muito grande para consolidar. Consulte os pedidos individualmente.');
  }
  const lotMap = new Map(lots.map(lot => [lot.id, lot]));
  const matched = new Set(lots.map(lot => loadOrderKey(lot.pcp_import_batch_id, lot.order_number)));
  if (lotMap.size !== lots.length || matched.size !== members.size || [...matched].some(key => !members.has(key))) {
    throw new Error('Os vínculos dos pedidos da carga mudaram. Atualize a consulta.');
  }

  const pieces = [];
  for (let offset = 0; offset < lots.length; offset += 100) {
    const ids = lots.slice(offset, offset + 100).map(lot => lot.id);
    const page = await readAll('production_pieces', PIECE, q => q.eq('is_active', true)
      .in('lot_id', ids).or(`status.is.null,status.not.in.(${CONSULTATION_EXCLUDED_STATUSES.join(',')})`), sectorId, signal);
    pieces.push(...page.map(piece => {
      const lot = lotMap.get(piece.lot_id);
      if (!lot || piece.pcp_import_batch_id && piece.pcp_import_batch_id !== lot.pcp_import_batch_id) {
        throw new Error('Os vínculos das peças da carga mudaram. Atualize a consulta.');
      }
      return { ...piece, pcp_import_batch_id: lot.pcp_import_batch_id, order_number: lot.order_number,
        pcp_order_load_code: members.get(loadOrderKey(lot.pcp_import_batch_id, lot.order_number)).load_code };
    }));
    if (pieces.length > MAX_ROWS) throw new Error('Carga muito grande para consolidar. Consulte os pedidos individualmente.');
  }
  const [orders, batches, currentMembers] = await Promise.all([
    readIds('production_orders', ORDER, lots.map(lot => lot.production_order_id || lot.order_id), sectorId, signal),
    readIds('promob_import_batches', BATCH, lots.map(lot => lot.pcp_import_batch_id), sectorId, signal),
    readLoadMembership(id, sectorId, signal),
  ]);
  assertScope();
  if (currentMembers.size !== members.size || [...members].some(([key, row]) => currentMembers.get(key)?.load_code !== row.load_code)) {
    throw new Error('Os pedidos da carga mudaram. Atualize a consulta.');
  }

  const loadOrders = [...new Set(assignments.map(row => row.order_number))].sort();
  const orderCount = loadOrders.length;
  const snapshot = consultationSnapshot({
    kind: 'load', id, record: { lot_code: assignments[0].load_code,
      customer_name: `${orderCount.toLocaleString('pt-BR')} ${orderCount === 1 ? 'pedido vinculado' : 'pedidos vinculados'}` },
    lots, pieces: unique(pieces), orders, batches,
  }, sectorId, signal);
  return { ...snapshot, target: { ...snapshot.target, load_orders: loadOrders } };
}

export async function loadOrderConsultation({kind,id,source},sectorId,signal) {
  if(!isConsultationTarget(kind,id)) throw new Error('Selecione um lote, pedido ou carga válida.');
  if (kind === 'load') return loadConsolidatedConsultation(id, sectorId, signal);
  if(kind==='general_lot') {
    guard(sectorId,signal);
    const {data:bundle,error}=await supabase.rpc('get_general_lot_consultation_v1',{p_batch_id:id}).abortSignal(signal);
    guard(sectorId,signal);
    if(error && error.code!=='PGRST202') throw Object.assign(new Error(error.code==='42501'?'Acesso não autorizado. Valide o setor novamente.':'Não foi possível atualizar a consulta. Confira a conexão e tente novamente.'), { code: error.code });
    if(!error){
      if(bundle?.version!==1 || bundle.complete!==true || bundle.sector_id!==sectorId || bundle.batch_id!==id || typeof bundle.found!=='boolean') throw new Error('O servidor não confirmou a consulta completa do lote. Atualize novamente.');
      if(!bundle.found)return {found:false,sector_id:sectorId};
      if(bundle.record?.id!==id || !['lots','pieces','orders','batches'].every(key=>Array.isArray(bundle[key]))
        || bundle.piece_count!==bundle.pieces.length || bundle.pieces.length>MAX_ROWS || new Set(bundle.pieces.map(p=>p.id)).size!==bundle.pieces.length
        || bundle.pieces.some(p=>p.pcp_import_batch_id && p.pcp_import_batch_id!==id)) throw new Error('O servidor não confirmou todos os vínculos do lote. Atualize novamente.');
      return consultationSnapshot({kind,id,source,record:bundle.record,lots:bundle.lots,pieces:bundle.pieces,orders:bundle.orders,batches:bundle.batches,asOf:bundle.as_of},sectorId,signal);
    }
  }
  await authorize(sectorId,signal);
  const table=kind==='piece' ? 'production_pieces' : kind==='general_lot' ? 'promob_import_batches' : kind==='order' ? 'production_orders' : 'production_lots';
  const columns=kind==='piece' ? PIECE : kind==='general_lot' ? BATCH : kind==='order' ? ORDER : LOT;
  const {data:record}=await read(supabase.from(table).select(columns).eq('id',id).maybeSingle(),sectorId,signal);
  if(!record || (kind==='piece' && !decorateConsultationPieces([record]).length)) return {found:false,sector_id:sectorId};
  let lots=[];
  if(kind==='lot') lots=[record];
  else if(kind==='general_lot') lots=await readAll('production_lots',LOT,q=>q.eq('pcp_import_batch_id',id),sectorId,signal);
  else if(kind==='order') lots=unique((await Promise.all(['production_order_id','order_id'].map(field=>readAll('production_lots',LOT,q=>q.eq(field,id),sectorId,signal)))).flat());
  const field=kind==='general_lot' ? 'pcp_import_batch_id' : kind==='order' ? 'production_order_id' : 'lot_id';
  let pieces=kind==='piece' ? [record] : await readAll('production_pieces',PIECE,q=>q.eq('is_active',true).eq(field,id),sectorId,signal);
  if(kind==='order' || kind==='general_lot') for(let i=0;i<lots.length;i+=100) {
    const ids=lots.slice(i,i+100).filter(l=>kind!=='order' || (l.production_order_id||l.order_id)===id).map(l=>l.id);
    if(ids.length) pieces.push(...await readAll('production_pieces',PIECE,q=>q.eq('is_active',true).is(field,null).in('lot_id',ids),sectorId,signal));
  }
  pieces=unique(pieces);
  if(pieces.length>MAX_ROWS) throw new Error('Consulta muito grande. Selecione um pedido menor.');
  lots=unique([...lots,...await readIds('production_lots',LOT,pieces.map(p=>p.lot_id).filter(lid=>!lots.some(l=>l.id===lid)),sectorId,signal)]);
  const lotMap=new Map(lots.map(l=>[l.id,l]));
  const [orders,batches]=await Promise.all([
    readIds('production_orders',ORDER,pieces.map(p=>p.production_order_id||lotMap.get(p.lot_id)?.production_order_id||lotMap.get(p.lot_id)?.order_id),sectorId,signal),
    readIds('promob_import_batches',BATCH,pieces.map(p=>p.pcp_import_batch_id||lotMap.get(p.lot_id)?.pcp_import_batch_id),sectorId,signal),
  ]);
  return consultationSnapshot({kind,id,source,record,lots,pieces,orders,batches},sectorId,signal);
}

function consultationSnapshot({kind,id,record,lots,pieces,orders,batches,asOf},sectorId,signal) {
  const lotMap=new Map(lots.map(l=>[l.id,l]));
  // Closed production stays fully consultable (read-only) from any entry point.
  const productionClosed = isConsultationProductionClosed({ kind, record, lots, batches });
  const decorated=contextualizeConsultationPieces(pieces,lots,orders,batches);
  guard(sectorId,signal);
  return {found:true,sector_id:sectorId,as_of:asOf || new Date().toISOString(),rows:decorated,
    target:{kind,id,code:kind==='piece' ? record.traceability_code||decorated[0]?.machining_code : kind==='general_lot' ? record.general_lot_code : kind==='order' ? record.order_number||record.order_code : record.lot_code,
      description:kind==='piece' ? record.piece_name||record.description : record.file_name||record.customer_name,archived:lots.some(l=>l.detail_archived_at),production_closed:productionClosed,
      ...(['general_lot','order','lot'].includes(kind) ? {completion_batches:unique(kind==='general_lot'?[record,...batches]:batches).map(batch=>({id:batch.id,general_lot_code:batch.general_lot_code,file_name:batch.file_name,production_archived:batch.production_archived,production_closed_at:batch.production_closed_at}))} : {}),
      ...(kind==='piece' ? {order_id:record.production_order_id||lotMap.get(record.lot_id)?.production_order_id||lotMap.get(record.lot_id)?.order_id} : {})}};
}


function contextualizeConsultationPieces(pieces,lots,orders,batches) {
  const lotMap=new Map(lots.map(l=>[l.id,l])),orderMap=new Map(orders.map(o=>[o.id,o])),batchMap=new Map(batches.map(b=>[b.id,b]));
  return decorateConsultationPieces(pieces.map(p=>{
    const lot=lotMap.get(p.lot_id),order=orderMap.get(p.production_order_id||lot?.production_order_id||lot?.order_id),batch=batchMap.get(p.pcp_import_batch_id||lot?.pcp_import_batch_id);
    return {...p,machining_code:pieceMachining(p).machiningCode||null,environment:p.environment_name||p.environment,order_number:p.order_number||order?.order_number||order?.order_code||lot?.order_number,
      lot_code:p.lot_code||lot?.lot_code,general_lot_code:p.general_lot_code||lot?.general_lot_code||batch?.general_lot_code,
      customer_name:p.customer_name||order?.customer_name||lot?.customer_name,
      pcp_import_batch_id:p.pcp_import_batch_id||lot?.pcp_import_batch_id};
  }));
}

/** Revalidate a bounded label selection with shared authorization and batched
 * parent reads. No full-lot expansion or per-piece authorization fanout. */
export async function loadOrderConsultationSelection(pieceIds,sectorId,signal) {
  if(!Array.isArray(pieceIds) || !pieceIds.length || pieceIds.length>200
    || new Set(pieceIds).size!==pieceIds.length || pieceIds.some(id=>!isConsultationTarget('piece',id))) {
    throw new Error('Selecione de 1 a 200 peças diferentes para conferir as etiquetas.');
  }
  const generation=getWorkspaceContext()?.generation;
  await authorize(sectorId,signal);
  const pieces=await readIds('production_pieces',PIECE,pieceIds,sectorId,signal);
  if(pieces.length!==pieceIds.length || pieces.some(piece=>piece.is_replacement===true)) throw new Error('Uma peça selecionada não está mais disponível como original neste setor. Atualize a lista.');
  const lots=await readIds('production_lots',LOT,pieces.map(piece=>piece.lot_id),sectorId,signal);
  const lotMap=new Map(lots.map(lot=>[lot.id,lot]));
  const [orders,batches]=await Promise.all([
    readIds('production_orders',ORDER,pieces.map(piece=>piece.production_order_id||lotMap.get(piece.lot_id)?.production_order_id||lotMap.get(piece.lot_id)?.order_id),sectorId,signal),
    readIds('promob_import_batches',BATCH,pieces.map(piece=>piece.pcp_import_batch_id||lotMap.get(piece.lot_id)?.pcp_import_batch_id),sectorId,signal),
  ]);
  const rows=contextualizeConsultationPieces(pieces,lots,orders,batches);
  if(rows.length!==pieceIds.length || rows.some(piece=>piece.is_replacement)) throw new Error('Uma peça selecionada não está mais disponível como original neste setor. Atualize a lista.');
  const byId=new Map(rows.map(piece=>[piece.id,piece]));
  guard(sectorId,signal);
  if(getWorkspaceContext()?.generation!==generation) throw new Error('O setor mudou. Faça uma nova consulta.');
  return {found:true,sector_id:sectorId,as_of:new Date().toISOString(),
    target:{kind:'piece',id:pieceIds[0],code:`selecao-${pieceIds.length}`,description:'Seleção de etiquetas salvas'},
    rows:pieceIds.map(id=>byId.get(id))};
}

// Enrich only the labels explicitly selected for export, in bounded batch reads.
// Never load the entire import file or use a machining program as a unique key.
export async function loadPieceLabelSources(pieces, sectorId, signal) {
  if (!Array.isArray(pieces) || pieces.length > 200) throw new Error('Selecione até 200 etiquetas por arquivo.');
  await authorize(sectorId, signal);
  const groups = new Map();
  for (const p of pieces) {
    // Reposição: a linha do PCP é a da peça original (mesmo código físico).
    const code = physicalTraceabilityCode(p);
    if (!p.pcp_import_batch_id || !code) continue;
    if (!groups.has(p.pcp_import_batch_id)) groups.set(p.pcp_import_batch_id, new Set());
    groups.get(p.pcp_import_batch_id).add(code);
  }
  const sources = [];
  for (const [batch, codes] of groups) {
    const keys = [...codes];
    for (let i = 0; i < keys.length; i += 100) {
      const { data } = await read(supabase.from('pcp_import_rows')
        .select('id,batch_id,barcode_normalized,row_number,row_hash,raw_cells,normalized_payload')
        .eq('batch_id', batch).in('barcode_normalized', keys.slice(i, i + 100)).limit(201), sectorId, signal);
      if (data?.length > 200) throw new Error('Origem PCP ambígua. Confira os registros antes de gerar as etiquetas.');
      sources.push(...(data || []));
    }
  }
  return sources;
}



const ORDER_PIECES_MAX = 800, ORDER_CHUNK = 100;
/**
 * Todas as peças do pedido (um cliente + um ambiente) com a linha do CSV de cada uma, para montar o módulo.
 * O pedido do sistema é o mesmo da coluna AC; as linhas são buscadas pelo código, pelos índices que já existem.
 * Só roda quando a pessoa pede a montagem.
 */
export async function loadPieceOrder(piece, moduleKey, sectorId, signal) {
  if (!moduleKey?.batch_id || !moduleKey.order || !piece?.id) return null;
  await authorize(sectorId, signal);
  const orderId = piece.production_order_id || (await read(supabase.from('production_pieces').select('id,production_order_id').eq('id', piece.id).limit(1), sectorId, signal)).data?.[0]?.production_order_id;
  if (!orderId) return null;
  const { data: found } = await read(supabase.from('production_pieces').select(PIECE).eq('production_order_id', orderId)
    .eq('pcp_import_batch_id', moduleKey.batch_id).order('id', { ascending: true }).limit(ORDER_PIECES_MAX + 1), sectorId, signal);
  if ((found?.length || 0) > ORDER_PIECES_MAX) throw new Error(`Pedido com mais de ${ORDER_PIECES_MAX} peças; a montagem não é exibida.`);
  // A reposição ocupa o lugar da original: fica só uma das duas, a que está aberta.
  const open = physicalTraceabilityCode(piece), pieces = [piece, ...(found || []).filter(item => item.id !== piece.id && !item.is_replacement && physicalTraceabilityCode(item) !== open)];
  const codes = [...new Set(pieces.map(physicalTraceabilityCode).filter(Boolean))], chunks = [];
  for (let i = 0; i < codes.length; i += ORDER_CHUNK) chunks.push(codes.slice(i, i + ORDER_CHUNK));
  const rows = (await Promise.all(chunks.map(async keys => (await read(supabase.from('pcp_import_rows').select('batch_id,barcode_normalized,row_number,raw_cells')
    .eq('batch_id', moduleKey.batch_id).in('barcode_normalized', keys).limit(ORDER_CHUNK * 2), sectorId, signal)).data || []))).flat()
    // Confere pela própria linha: mesmo pedido e mesmo cliente/ambiente.
    .filter(row => String(row.raw_cells?.[28] ?? '').trim() === moduleKey.order && String(row.raw_cells?.[1] ?? '').trim() === moduleKey.customer_context);
  const rowByCode = new Map(rows.map(row => [row.barcode_normalized, row]));
  // A carga só complementa o título: sem permissão ou sem carga, a montagem continua.
  const load = await read(supabase.from('pcp_order_load_assignments').select('load_code').eq('batch_id', moduleKey.batch_id).eq('order_number', moduleKey.order).limit(1), sectorId, signal)
    .then(({ data }) => data?.[0]?.load_code || null, cause => { if (signal?.aborted) throw cause; return null; });
  return { pieces: pieces.filter(item => rowByCode.has(physicalTraceabilityCode(item))), rowByCode, load };
}

