import { supabase } from '@/lib/supabaseClient';
import { getWorkspaceContext, workspaceError } from '@/lib/sectorWorkspaceRuntime.mjs';
import { pieceMaterialAppearance } from '@/lib/pieceMaterialAppearance.mjs';
import { measureLotIntegritySheetUsage } from '@/lib/lotIntegritySheetUsage.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = 'id,lot_id,pcp_import_batch_id,color,material,width,height,thickness,is_replacement,status';
const PAGE_SIZE = 500;
const LOTS_PER_QUERY = 100;
const MAX_ROWS = 50_000;
const READ_TIMEOUT_MS = 15_000;

function abortError() {
  return new DOMException('Geração do relatório cancelada.', 'AbortError');
}

async function readPage(query, guard, signal, detail = 'as cores') {
  guard();
  const controller = new AbortController();
  let rejectAbort;
  const aborted = new Promise((_, reject) => { rejectAbort = reject; });
  const onAbort = () => { controller.abort(); rejectAbort(abortError()); };
  signal?.addEventListener('abort', onAbort, { once: true });
  let timeout;
  try {
    const result = await Promise.race([
      query.abortSignal(controller.signal),
      aborted,
      new Promise((_, reject) => {
        timeout = setTimeout(() => {
          controller.abort();
          reject(new Error(`Tempo limite ao carregar ${detail}. Tente gerar o relatório novamente.`));
        }, READ_TIMEOUT_MS);
      }),
    ]);
    guard();
    if (result.error) throw Object.assign(new Error(`Não foi possível carregar ${detail} dos pedidos. Tente novamente.`), { code: result.error.code });
    if (!Array.isArray(result.data)) throw new Error(`Não foi possível confirmar ${detail} dos pedidos. Atualize a página.`);
    return result.data;
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener('abort', onAbort);
  }
}

function beginReportRead(batchId, clientLots, signal) {
  if (!UUID.test(batchId || '') || !Array.isArray(clientLots)
    || clientLots.some(lot => !UUID.test(lot?.lot_id || ''))) {
    throw new Error('Selecione um lote válido antes de gerar o relatório.');
  }
  const context = getWorkspaceContext();
  const guard = () => {
    if (signal?.aborted) throw abortError();
    if (!context?.id || getWorkspaceContext() !== context) {
      throw workspaceError('O setor mudou. Gere o relatório novamente no setor atual.');
    }
  };
  guard();
  return guard;
}

export async function fetchLotIntegrityReportLoads({ batchId, clientLots, signal } = {}) {
  const guard = beginReportRead(batchId, clientLots, signal);
  const lotIds = [...new Set(clientLots.map(lot => lot.lot_id))];
  const loadsByLot = Object.create(null);
  for (let start = 0; start < lotIds.length; start += LOTS_PER_QUERY) {
    const ids = lotIds.slice(start, start + LOTS_PER_QUERY);
    const lots = await readPage(supabase.from('production_lots').select('id,pcp_import_batch_id,order_number')
      .eq('pcp_import_batch_id', batchId).in('id', ids), guard, signal, 'as cargas');
    const returnedIds = new Set(lots.map(lot => lot.id));
    if (lots.length !== ids.length || lots.some(lot => lot.pcp_import_batch_id !== batchId)
      || !ids.every(id => returnedIds.has(id))) {
      throw new Error('Os vínculos dos pedidos mudaram. Atualize a página antes de gerar o relatório.');
    }
    // Use the canonical order number for each filtered lot row. Its display
    // code can differ from the order number used by the PCP workbook.
    const orders = [...new Set(lots.map(lot => lot.order_number).filter(Boolean))];
    if (!orders.length) continue;
    const assignments = await readPage(supabase.from('pcp_order_load_assignments').select('batch_id,order_number,load_code')
      .eq('batch_id', batchId).in('order_number', orders), guard, signal, 'as cargas');
    const allowed = new Set(orders);
    const byOrder = new Map(assignments.map(row => {
      if (row.batch_id !== batchId || !allowed.has(row.order_number)) {
        throw new Error('Os vínculos das cargas mudaram. Atualize a página antes de gerar o relatório.');
      }
      return [row.order_number, row.load_code];
    }));
    for (const lot of lots) {
      if (byOrder.has(lot.order_number)) loadsByLot[lot.id] = byOrder.get(lot.order_number);
    }
  }
  return loadsByLot;
}

/** Each original/root represents one logical piece. A replacement never
 * contributes a second copy of its original's color. */
export async function fetchLotIntegrityReportColors({ batchId, clientLots, signal } = {}) {
  const guard = beginReportRead(batchId, clientLots, signal);
  const lots = new Map(clientLots.map(lot => [lot.lot_id, { total: lot.total_pieces, groups: new Map(), count: 0 }]));
  const lotIds = [...lots.keys()];
  let scanned = 0;
  for (let start = 0; start < lotIds.length; start += LOTS_PER_QUERY) {
    const ids = lotIds.slice(start, start + LOTS_PER_QUERY);
    const allowed = new Set(ids);
    let after = null;
    for (;;) {
      let query = supabase.from('production_pieces').select(COLUMNS)
        .eq('pcp_import_batch_id', batchId).in('lot_id', ids)
        .or('is_replacement.eq.false,is_replacement.is.null')
        .order('id', { ascending: true }).limit(PAGE_SIZE);
      if (after) query = query.gt('id', after);
      const rows = await readPage(query, guard, signal);
      if (rows.length > PAGE_SIZE) throw new Error('Resposta de cores inválida. Atualize a página.');
      for (const piece of rows) {
        if (!UUID.test(piece?.id || '') || piece.pcp_import_batch_id !== batchId
          || !allowed.has(piece.lot_id) || (after && piece.id <= after)) {
          throw new Error('Os vínculos dos pedidos mudaram. Atualize a página antes de gerar o relatório.');
        }
        after = piece.id;
        scanned += 1;
        if (scanned > MAX_ROWS) throw new Error('Relatório muito grande. Restrinja os filtros dos pedidos e tente novamente.');
        if (piece.is_replacement === true || ['cancelled', 'canceled'].includes(String(piece.status || '').toLowerCase())) continue;
        const lot = lots.get(piece.lot_id);
        const appearance = pieceMaterialAppearance(piece);
        const key = JSON.stringify([appearance.color, appearance.material, appearance.colorSource, appearance.cavaColor]);
        const usage = measureLotIntegritySheetUsage(piece);
        const existing = lot.groups.get(key);
        const group = existing || { ...appearance, quantity: 0, sheetUsage: usage };
        if (existing) {
          // A color group already has one material, so its stock denominator
          // stays fixed. Add counters in place rather than re-merging all rows.
          for (const field of ['pieces', 'areaKnownPieces', 'areaM2', 'sheetKnownPieces', 'sheetEquivalents']) {
            group.sheetUsage[field] += usage[field];
          }
        }
        group.quantity += 1;
        lot.groups.set(key, group);
        lot.count += 1;
      }
      if (rows.length < PAGE_SIZE) break;
    }
  }
  guard();
  const colorsByLot = Object.create(null);
  for (const [lotId, lot] of lots) {
    // The page snapshot supplies the canonical number of roots. Refuse a
    // partial result if rows were added/deleted or access changed while reading.
    const expected = Number(lot.total);
    if (lot.total != null && Number.isSafeInteger(expected) && expected >= 0 && expected !== lot.count) {
      throw new Error('As peças dos pedidos mudaram durante a consulta. Atualize os dados e gere o relatório novamente.');
    }
    colorsByLot[lotId] = [...lot.groups.values()].sort((a, b) =>
      a.color.localeCompare(b.color, 'pt-BR') || a.material.localeCompare(b.material, 'pt-BR')
      || String(a.colorSource).localeCompare(String(b.colorSource)) || a.cavaColor.localeCompare(b.cavaColor, 'pt-BR'));
  }
  return colorsByLot;
}

