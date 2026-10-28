const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value || '');
const firstUuid = (...values) => values.find(uuid);

// Resolve canonical identities without coupling the alert action to a route.
// Display lot/order numbers must never be treated as resource UUIDs.
export function mesAlertFullDetailTarget({ piece, lot, alert } = {}) {
  const metadata = alert?.metadata || {};
  const pieceId = firstUuid(piece?.id, metadata.piece_id, metadata.original_piece_id);
  if (pieceId) return { kind: 'piece', id: pieceId };
  const lotId = firstUuid(piece?.lot_id, lot?.id, metadata.client_lot_id, metadata.lot_id);
  if (lotId) return { kind: 'lot', id: lotId };
  const orderId = firstUuid(piece?.production_order_id, metadata.production_order_id);
  if (orderId) return { kind: 'order', id: orderId };
  return null;
}

// Preserve existing deep links; alert buttons use the in-page target above.
export function mesAlertFullDetailUrl(input) {
  const target = mesAlertFullDetailTarget(input);
  return target ? `/consulta-pedidos?${new URLSearchParams({ ...target, ...(target.kind === 'piece' ? { detail: '1' } : {}) })}` : null;
}
