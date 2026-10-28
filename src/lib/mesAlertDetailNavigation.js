const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');
const firstUuid = (...values) => values.find(uuid);

// Reuse the canonical consultation, including its authorization and existing
// detail modal. Never turn a display lot/order number into a resource UUID.
export function mesAlertFullDetailUrl({ piece, lot, alert } = {}) {
  const metadata = alert?.metadata || {};
  const pieceId = firstUuid(piece?.id, metadata.piece_id, metadata.original_piece_id);
  if (pieceId) return `/consulta-pedidos?${new URLSearchParams({ kind: 'piece', id: pieceId, detail: '1' })}`;
  const lotId = firstUuid(piece?.lot_id, lot?.id, metadata.client_lot_id, metadata.lot_id);
  if (lotId) return `/consulta-pedidos?${new URLSearchParams({ kind: 'lot', id: lotId })}`;
  const orderId = firstUuid(piece?.production_order_id, metadata.production_order_id);
  if (orderId) return `/consulta-pedidos?${new URLSearchParams({ kind: 'order', id: orderId })}`;
  return null;
}
