import { replacementDisplayPiece } from './replacementPieceModel';

// Pieces without a general lot still need a card so nothing disappears from the queue.
export const NO_LOT = 'sem-lote';

export const REPLACEMENT_QUEUE_ORDERS = [
  ['oldest', 'Mais antigas primeiro (entrada na reposição)'],
  ['lot', 'Por lote · lote mais antigo primeiro'],
];

export function replacementLotCode(item = {}) {
  return String(replacementDisplayPiece(item).general_lot_code || item.client_lot_code || item.lot_code || '').trim() || NO_LOT;
}

export const replacementLotLabel = code => code === NO_LOT ? 'Sem lote' : `Lote ${code}`;

/** Lots in queue order: the first lot is the one holding the oldest request. */
export function summarizeReplacementLots(items = []) {
  const lots = new Map();
  items.forEach((item, index) => {
    const code = replacementLotCode(item);
    const lot = lots.get(code) || { code, count: 0, firstIndex: index, orders: new Set(), oldestAt: null };
    lot.count += 1;
    const order = replacementDisplayPiece(item).order_number;
    if (order) lot.orders.add(String(order));
    const at = Date.parse(item.created_at || item.requested_at || '');
    if (Number.isFinite(at) && (lot.oldestAt === null || at < lot.oldestAt)) lot.oldestAt = at;
    lots.set(code, lot);
  });
  return [...lots.values()].sort((a, b) => a.firstIndex - b.firstIndex)
    .map(({ code, count, orders, oldestAt }) => ({ code, count, orders: orders.size, oldestAt }));
}

/** The server already returns the oldest request first; "lot" keeps each lot together in that priority. */
export function orderReplacementQueue(items = [], mode = 'oldest') {
  if (mode !== 'lot') return items;
  const first = new Map();
  items.forEach((item, index) => { const code = replacementLotCode(item); if (!first.has(code)) first.set(code, index); });
  return items.map((item, index) => ({ item, index, lot: first.get(replacementLotCode(item)) }))
    .sort((a, b) => a.lot - b.lot || a.index - b.index).map(entry => entry.item);
}

export const isInReplacementLot = (item, lot) => !lot || replacementLotCode(item) === lot;

/** Groups of the station queue, in the order the station shows them. */
export const REPLACEMENT_QUEUE_GROUPS = [
  ['available', 'Disponíveis agora'],
  ['awaiting_release', 'Solicitadas · aguardando liberação'],
  ['on_way', 'A caminho'],
  ['completed', 'Últimas baixas do turno'],
];

/** Without a choice, show what can be produced now; with nothing available, the pending requests. */
export function defaultReplacementGroup(queue = {}) {
  const page = queue.awaiting_release_page;
  const pending = queue.awaiting_release?.length || Number(queue.summary?.awaiting_release) > 0 || Number(page?.total) > 0;
  return !queue.available?.length && pending ? 'awaiting_release' : 'available';
}
