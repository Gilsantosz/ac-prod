// Cruzamento lote × pedido × carga, e abertura de peça (desenho, 3D e roteiro) no chat.
// Só leitura por GET, com o JWT e o setor do usuário: valem as mesmas permissões das telas.
import { consultationSearchHref, isConsultationLoadCode } from '../shared/consultationSearchIntent.mjs';
import { lookupPiece, describePiece } from './copilot-pieces.mjs';
import { STAGES } from '../shared/pieceAnswers.mjs';

const PAGE = 1000;
const MAX_PIECES = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CODE = /^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,59}$/u;
const list = (values) => `in.(${values.map((value) => `"${String(value).replace(/["\\]/g, '')}"`).join(',')})`;
const exactly = (value) => `ilike.${String(value).replace(/[\\%_*]/g, '')}`;
const unique = (values) => [...new Set(values.filter(Boolean))];

async function read({ database, headers, fetcher }, table, params) {
  const response = await fetcher(`${database}/rest/v1/${table}?${new URLSearchParams(params)}`, { headers, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`${table}: consulta indisponível ou sem permissão; não representa ausência de registros.`);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error(`${table}: resposta inválida.`);
  return rows;
}

export async function crossComposition(args, scope, onAction) {
  const wanted = {};
  for (const key of ['lote', 'pedido', 'carga']) {
    const value = String(args?.[key] ?? '').trim();
    if (!value) continue;
    if (!CODE.test(value)) throw new Error(`Código de ${key} inválido.`);
    wanted[key] = value;
  }
  if (!Object.keys(wanted).length) throw new Error('Informe ao menos um: lote, pedido ou carga.');
  // A peça se liga ao pedido pelo lote do pedido (production_lots): na própria peça,
  // pedido e lote geral costumam estar vazios.
  const batchColumns = 'id,general_lot_code';
  const lotParams = { select: 'id,lot_code,order_number,customer_name,pcp_import_batch_id', order: 'id.asc', limit: String(PAGE) };
  let batches = [];
  if (wanted.lote) {
    batches = await read(scope, 'promob_import_batches', { select: batchColumns, general_lot_code: exactly(wanted.lote), limit: '20' });
    // O número pode ser o lote do pedido, e não o lote geral.
    if (batches.length) lotParams.pcp_import_batch_id = list(batches.map((batch) => batch.id));
    else lotParams.lot_code = exactly(wanted.lote);
  }
  if (wanted.pedido) lotParams.order_number = exactly(wanted.pedido);
  let assignments = [];
  if (wanted.carga) {
    assignments = await read(scope, 'pcp_order_load_assignments', { select: 'batch_id,order_number,load_code', load_code: exactly(wanted.carga), limit: '500' });
    if (!assignments.length) return { busca: wanted, encontrado: false, motivo: `Carga ${wanted.carga} sem pedidos atribuídos neste setor.` };
    if (!lotParams.pcp_import_batch_id) lotParams.and = `(pcp_import_batch_id.${list(unique(assignments.map((row) => row.batch_id)))})`;
    if (!lotParams.order_number) lotParams.order_number = list(unique(assignments.map((row) => row.order_number)));
  }
  const pairs = new Set(assignments.map((row) => JSON.stringify([row.batch_id, row.order_number])));
  const found = await read(scope, 'production_lots', lotParams);
  const lots = new Map(found.filter((lot) => !wanted.carga || pairs.has(JSON.stringify([lot.pcp_import_batch_id, lot.order_number]))).map((lot) => [lot.id, lot]));
  const notFound = { busca: wanted, encontrado: false, motivo: 'Nada atende à combinação informada neste setor. Os códigos podem existir separados, sem vínculo entre si.' };
  if (!lots.size) return notFound;
  let partial = found.length >= PAGE;
  const pieces = [];
  const ids = [...lots.keys()];
  for (let start = 0; start < ids.length && pieces.length < MAX_PIECES; start += 80) {
    for (let offset = 0; pieces.length < MAX_PIECES; offset += PAGE) {
      const rows = await read(scope, 'production_pieces', { select: 'lot_id,status,current_stage,is_replacement,is_blocked', is_active: 'eq.true',
        lot_id: list(ids.slice(start, start + 80)), order: 'id.asc', limit: String(PAGE), offset: String(offset) });
      pieces.push(...rows);
      if (rows.length < PAGE) break;
    }
  }
  if (pieces.length >= MAX_PIECES) partial = true;
  const batchIds = unique([...lots.values()].map((lot) => lot.pcp_import_batch_id)).slice(0, 20);
  if (batchIds.length) {
    if (!batches.length) batches = await read(scope, 'promob_import_batches', { select: batchColumns, id: list(batchIds), limit: '20' });
    if (!wanted.carga) assignments = await read(scope, 'pcp_order_load_assignments', { select: 'batch_id,order_number,load_code', batch_id: list(batchIds), limit: '1000' });
  }
  const generalCode = new Map(batches.map((batch) => [batch.id, batch.general_lot_code]));
  const loadsOf = (batch, order) => unique(assignments.filter((row) => row.batch_id === batch && row.order_number === order).map((row) => row.load_code));
  const orders = new Map();
  for (const piece of pieces) {
    const lot = lots.get(piece.lot_id);
    if (!lot) continue;
    const key = JSON.stringify([lot.pcp_import_batch_id, lot.order_number]);
    const item = orders.get(key) || { pedido: lot.order_number, lote_geral: generalCode.get(lot.pcp_import_batch_id) || null, lote_pedido: lot.lot_code, cliente: lot.customer_name,
      cargas: loadsOf(lot.pcp_import_batch_id, lot.order_number), pecas: 0, concluidas: 0, faltando: 0, faltando_por_etapa: {}, bloqueadas: 0, reposicoes: 0 };
    item.pecas += 1;
    if (piece.status === 'completed') item.concluidas += 1;
    else if (piece.status !== 'cancelled') { item.faltando += 1; const stage = STAGES[piece.current_stage] || piece.current_stage || 'sem etapa'; item.faltando_por_etapa[stage] = (item.faltando_por_etapa[stage] || 0) + 1; }
    if (piece.is_blocked) item.bloqueadas += 1;
    if (piece.is_replacement) item.reposicoes += 1;
    orders.set(key, item);
  }
  if (!orders.size) return notFound;
  const result = [...orders.values()].sort((a, b) => b.faltando - a.faltando);
  for (const batch of batchIds.slice(0, 3)) {
    const code = generalCode.get(batch);
    if (UUID.test(batch)) onAction?.({ label: `Abrir lote ${code || ''}`.trim(), path: consultationSearchHref({ kind: 'general_lot', id: batch }) });
  }
  for (const load of unique(result.flatMap((item) => item.cargas)).slice(0, 3)) {
    if (isConsultationLoadCode(load)) onAction?.({ label: `Abrir carga ${load}`, path: consultationSearchHref({ kind: 'load', id: load }) });
  }
  const sum = (key) => result.reduce((total, item) => total + item[key], 0);
  return { busca: wanted, encontrado: true, criterio: 'Situação registrada em cada peça; a Consulta também considera baixas externas e pode mostrar mais concluídas.', totais: { pedidos: result.length, pecas: sum('pecas'), concluidas: sum('concluidas'), faltando: sum('faltando'), bloqueadas: sum('bloqueadas'), reposicoes: sum('reposicoes') },
    ...(partial ? { aviso: `Leitura parcial: só as primeiras ${MAX_PIECES} peças. Restrinja por pedido ou carga.` } : {}),
    pedidos: result.slice(0, 25), pedidos_omitidos: Math.max(0, result.length - 25) };
}

/** Localiza a peça e oferece no chat o botão do desenho, 3D, roteiro e posição no processo. */
export async function openPiece(args, { sectorId, headers, fetcher }, onAction) {
  const code = String(args?.codigo ?? '').trim().slice(0, 120);
  if (!code) throw new Error('Informe o código da peça.');
  const found = await lookupPiece({ code, sectorId, headers, fetcher });
  if (!found) return { erro: 'Busca de peças indisponível; não significa que a peça não exista.' };
  const exact = found.exact ? found.rows.filter((row) => row.id === found.exact) : found.rows;
  for (const row of exact.slice(0, 5)) {
    if (UUID.test(row.id || '')) onAction?.({ label: `Ver desenho e 3D · ${row.traceability_code || row.piece_name || code}`, action: 'open_piece_detail', pieceId: row.id });
  }
  return { encontradas: exact.length, pecas: exact.slice(0, 5).map(describePiece),
    aviso: exact.length ? 'O botão do desenho, 3D e roteiro já está abaixo da resposta; diga isso ao usuário.' : 'Nenhuma peça com esse código no setor.' };
}
