import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext } from '@/lib/sectorWorkspaceRuntime.mjs';
import { CONSULTATION_EXCLUDED_STATUSES, decorateConsultationPieces, isConsultationTarget } from './orderConsultationModel.mjs';
import { pieceMachining, pieceMachiningText } from './pieceMachining.mjs';
import { isConsultationProductionClosed, isPcpProductionClosed } from './orderConsultationLifecycle.mjs';
import { consultationIdentifierReads, invalidateConsultationIdentifierReads } from './consultationIdentifierReadCache';

const LOT='id,lot_code,order_number,production_order_id,order_id,pcp_import_batch_id,general_lot_code,customer_name,created_at,detail_archived_at,status,current_status';
const ORDER='id,order_code,order_number,customer_order_number,system_order_number,customer_name,created_at';
const BATCH='id,general_lot_code,file_name,created_at,production_archived,production_closed_at,documented_missing_parts';
const PIECE='id,traceability_code,piece_code,machining_code,machining_side_a,machining_side_b,machining_source,piece_name,description,material,color,length,width,thickness,height,quantity,lot_id,production_order_id,pcp_import_batch_id,is_active,is_rework,is_replacement,is_blocked,block_reason,status,current_stage,updated_at,route_steps,completed_steps,manual_joinery,manual_joinery_reason,requires_joinery,environment,environment_name,order_number,lot_code,general_lot_code,customer_name,module_name,grain_direction,edge_front,edge_back,edge_left,edge_right,sequence_number,total_in_lot,pcp_item:production_lot_items!production_pieces_legacy_production_lot_item_id_fkey(product_code)';
const MAX_ROWS=50000;
const READ_PAGE_SIZE=1000;
const escapeLike=value=>String(value).replace(/[\\%_]/g,'\\$&');
// .or() is raw PostgREST grammar. Quote literals, then let the client percent
// encode the URL; reserved commas/parentheses must stay inside the value.
const filterLiteral=value=>`"${String(value).replace(/\\/g,'\\\\').replace(/"/g,'\\"')}"`;
const searches = consultationIdentifierReads;
export const clearOrderConsultationSearchCache = invalidateConsultationIdentifierReads;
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

async function performSearch({mode,text,after},sectorId,signal) {
  const term=String(text||'').trim();
  if (!['lot','order','barcode'].includes(mode) || !term || term.length>80 || /[\u0000-\u001f\u007f]/.test(term)) throw new Error('Confira o número e o tipo da busca.');
  if(after && !isConsultationTarget('piece',after)) throw new Error('Página de busca inválida. Faça uma nova consulta.');
  await authorize(sectorId,signal);
  let options=[];const like=`%${escapeLike(term)}%`;
  const query=async(table,columns,field)=>{
    const {data}=await read(supabase.from(table).select(columns).ilike(field,like).order('created_at',{ascending:false}).limit(31),sectorId,signal);
    return data || [];
  };
  if (mode==='lot') {
    const [batches,lots]=await Promise.all([query('promob_import_batches',BATCH,'general_lot_code'),query('production_lots',LOT,'lot_code')]);
    options=[...batches.map(b=>({kind:'general_lot',id:b.id,code:b.general_lot_code,label:'Lote geral / carga',context:b.file_name,created_at:b.created_at})),
      ...lots.map(l=>({kind:'lot',id:l.id,code:l.lot_code,label:'Lote do pedido',context:l.order_number,created_at:l.created_at}))];
  } else if (mode==='order') {
    const expression=['order_code','order_number','customer_order_number','system_order_number'].map(field=>`${field}.ilike.${filterLiteral(like)}`).join(',');
    // Keep older exact primary numbers visible even if many newer aliases
    // contain that number. Two bounded reads replace four full alias reads.
    const exact=['order_number','order_code'].map(field=>`${field}.eq.${filterLiteral(term)}`).join(',');
    const results=await Promise.all([exact,expression].map(filters=>read(supabase.from('production_orders').select(ORDER).or(filters).order('created_at',{ascending:false}).limit(31),sectorId,signal)));
    options=unique(results.flatMap(result=>result.data||[])).map(o=>({kind:'order',id:o.id,code:o.order_number||o.order_code,label:'Pedido',context:o.customer_name,created_at:o.created_at}));
  } else {
    const expression=['traceability_code','machining_side_a','machining_side_b','piece_code'].map(field=>
      `${field}.${field.startsWith('machining_')?'ilike':'eq'}.${filterLiteral(field.startsWith('machining_')?escapeLike(term):term)}`).join(',');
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
export async function loadOrderConsultation({kind,id,source},sectorId,signal) {
  if(!isConsultationTarget(kind,id)) throw new Error('Selecione um lote ou pedido válido.');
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
  if (kind === 'general_lot' && isPcpProductionClosed(record) && source !== 'pcp') {
    return { found: false, sector_id: sectorId, production_closed: true, history_search: record.general_lot_code };
  }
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

function consultationSnapshot({kind,id,source,record,lots,pieces,orders,batches,asOf},sectorId,signal) {
  const lotMap=new Map(lots.map(l=>[l.id,l]));
  const productionClosed = isConsultationProductionClosed({ kind, record, lots, batches });
  if (productionClosed && source !== 'pcp') {
    return { found: false, sector_id: sectorId, production_closed: true, history_search: batches[0]?.general_lot_code || record.general_lot_code || record.order_number || record.lot_code };
  }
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
    if (!p.pcp_import_batch_id || !p.traceability_code) continue;
    if (!groups.has(p.pcp_import_batch_id)) groups.set(p.pcp_import_batch_id, new Set());
    groups.get(p.pcp_import_batch_id).add(p.traceability_code);
  }
  const sources = [];
  for (const [batch, codes] of groups) {
    const keys = [...codes];
    for (let i = 0; i < keys.length; i += 100) {
      const { data } = await read(supabase.from('pcp_import_rows')
        .select('batch_id,barcode_normalized,row_number,raw_cells,normalized_payload')
        .eq('batch_id', batch).in('barcode_normalized', keys.slice(i, i + 100)).limit(201), sectorId, signal);
      if (data?.length > 200) throw new Error('Origem PCP ambígua. Confira os registros antes de gerar as etiquetas.');
      sources.push(...(data || []));
    }
  }
  return sources;
}


