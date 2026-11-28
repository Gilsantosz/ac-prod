// Cargas por lote nos cards da Consulta. Uma carga fecha quando todos os seus
// pedidos concluíram o roteiro de produção do CSV do plano de corte (Separação e
// Embalagem ficam fora). O cálculo é do banco (get_consultation_lot_loads_v1);
// aqui só validamos, agrupamos por lote e formatamos.
import { isConsultationLoadCode } from '../../shared/consultationSearchIntent.mjs';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const count = value => Number.isSafeInteger(value) && value >= 0;
const number = value => value.toLocaleString('pt-BR');
const plural = (value, one, many) => `${number(value)} ${value === 1 ? one : many}`;
// "4247800" depois de "424799": códigos numéricos em ordem natural.
const compareCodes = (a, b) => a.localeCompare(b, 'pt-BR', { numeric: true, sensitivity: 'base' }) || (a < b ? -1 : a > b ? 1 : 0);

function validRow(row) {
  return row && typeof row === 'object' && UUID.test(row.batch_id || '') && isConsultationLoadCode(row.load_code)
    && count(row.order_count) && row.order_count > 0 && count(row.completed_orders) && row.completed_orders <= row.order_count
    && count(row.piece_count) && count(row.pending_pieces) && row.pending_pieces <= row.piece_count
    && typeof row.closed === 'boolean' && row.closed === (row.completed_orders === row.order_count && row.piece_count > 0);
}

/**
 * Agrupa as linhas do banco por lote. Lotes sem planilha de cargas não aparecem
 * no resultado (o card não mostra a linha de cargas). Uma linha inconsistente
 * invalida a leitura inteira: nunca mostramos um total parcial.
 */
export function summarizeLotLoads(rows, batchIds) {
  const requested = new Set(batchIds || []);
  if (!Array.isArray(rows) || rows.some(row => !validRow(row) || (requested.size && !requested.has(row.batch_id)))) {
    throw new Error('Não foi possível confirmar as cargas dos lotes. Atualize os lotes.');
  }
  const byBatch = {};
  for (const row of rows) {
    const lot = byBatch[row.batch_id] ||= { total: 0, closed: 0, pendingPieces: 0, loads: [] };
    if (lot.loads.some(load => load.code === row.load_code)) throw new Error('Não foi possível confirmar as cargas dos lotes. Atualize os lotes.');
    lot.loads.push({ code: row.load_code, orders: row.order_count, completedOrders: row.completed_orders,
      pieces: row.piece_count, pendingPieces: row.pending_pieces, closed: row.closed });
    lot.total += 1;
    if (row.closed) lot.closed += 1;
    lot.pendingPieces += row.pending_pieces;
  }
  for (const lot of Object.values(byBatch)) {
    lot.loads.sort((a, b) => compareCodes(a.code, b.code));
    lot.open = lot.total - lot.closed;
    lot.allClosed = lot.closed === lot.total;
  }
  return byBatch;
}

/** Texto curto da linha do card: "12/14 cargas fechadas". */
export function lotLoadsLabel(summary) {
  return `${number(summary.closed)}/${number(summary.total)} ${summary.total === 1 ? 'carga fechada' : 'cargas fechadas'}`;
}

/** Frase completa para leitores de tela e para o topo do painel. */
export function lotLoadsSentence(summary) {
  return summary.allClosed
    ? summary.total === 1 ? 'A carga está fechada' : `Todas as ${number(summary.total)} cargas estão fechadas`
    : `${number(summary.closed)} de ${plural(summary.total, 'carga fechada', 'cargas fechadas')}`;
}

/** Detalhe de uma carga na lista do painel. */
export function loadDetail(load) {
  if (load.closed) return `${plural(load.orders, 'pedido', 'pedidos')} · ${plural(load.pieces, 'peça concluída', 'peças concluídas')}`;
  const orders = `${number(load.completedOrders)} de ${plural(load.orders, 'pedido concluído', 'pedidos concluídos')}`;
  return load.pendingPieces > 0 ? `${orders} · ${plural(load.pendingPieces, 'peça faltante', 'peças faltantes')}` : orders;
}

/** Aba aberta primeiro: "Fechadas", a não ser que nenhuma carga tenha fechado. */
export const defaultLoadsTab = summary => (summary.closed > 0 ? 'closed' : 'open');
