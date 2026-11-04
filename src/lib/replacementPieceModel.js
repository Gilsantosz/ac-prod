import { pieceProjectSpecification } from './pieceProjectSpecification.mjs';
import { pieceMachining } from './pieceMachining.mjs';
const value = (...values) => values.find(item => item != null && String(item).trim() !== '') ?? '';

/** Keep the machining identifier separate from the barcode accepted by the station. */
export function replacementDisplayPiece(order = {}) {
  const original = order.original_piece || {};
  const replacement = order.replacement_piece || {};
  const programs = pieceMachining(original);
  const machining = programs.machiningCode;
  const candidate = value(order.canonical_barcode, order.replacement_barcode, order.barcode, replacement.traceability_code, replacement.piece_uid, original.traceability_code);
  const trace = [machining, original.piece_code, original.code].includes(candidate) && !value(order.replacement_barcode, order.barcode, replacement.traceability_code, original.traceability_code) ? '' : candidate;
  const dimensions = pieceProjectSpecification({ piece_name: value(replacement.piece_name, replacement.name, original.piece_name, original.name),
    length: value(replacement.length, original.length, order.dimensions?.length),
    width: value(replacement.width, original.width, order.dimensions?.width),
    thickness: value(replacement.thickness, original.thickness, order.thickness) });
  return {
    ...original, ...replacement,
    id: replacement.id || original.id,
    piece_name: value(replacement.piece_name, replacement.name, original.piece_name, original.name),
    traceability_code: trace,
    machining_code: machining,
    ...(Object.hasOwn(original, 'machining_side_a') || Object.hasOwn(original, 'machining_side_b') ? {
      machining_side_a: programs.machiningSideA,
      machining_side_b: programs.machiningSideB,
    } : {}),
    machining_source: programs.machiningSource,
    length: dimensions.length,
    width: dimensions.width,
    thickness: dimensions.thickness,
    material: value(replacement.material, original.material, order.material),
    color: value(replacement.color, original.color, order.color),
    general_lot_code: value(order.resolved_general_lot, order.general_lot_code, original.general_lot_code),
    order_number: value(order.order_number, original.order_number, order.client_lot_code),
    pcp_order_load_code: value(order.pcp_order_load_code, original.pcp_order_load_code),
    customer_name: value(order.customer_name, original.customer_name),
    environment: value(order.environment_name, original.environment, original.environment_name),
    route_steps: order.route_steps || order.route || replacement.route_steps || original.route_steps || [],
    completed_steps: replacement.completed_steps || order.completed_steps || [],
  };
}

export function matchesReplacementSearch(order, mode, search) {
  const term = String(search || '').trim().toLocaleUpperCase('pt-BR');
  if (!term) return true;
  const piece = replacementDisplayPiece(order);
  const names = [piece.piece_name, order.original_piece?.piece_name, order.replacement_piece?.piece_name];
  const fields = mode === 'name' ? names
    : mode === 'lot' ? [piece.general_lot_code, order.client_lot_code, order.lot_code]
    : mode === 'order' ? [piece.order_number]
    : mode === 'barcode' ? [piece.traceability_code, order.original_piece?.traceability_code]
    : mode === 'machining' ? [piece.machining_side_a, piece.machining_side_b, piece.machining_code]
    : [piece.general_lot_code, piece.order_number, piece.traceability_code, piece.machining_side_a, piece.machining_side_b, piece.machining_code, ...names, piece.customer_name, order.replacement_code];
  return fields.some(field => {
    const candidate = String(field || '').toLocaleUpperCase('pt-BR');
    if (['barcode', 'machining'].includes(mode)) return candidate === term;
    const withoutAccents = text => text.normalize('NFD').replace(/\p{M}/gu, '');
    return ['name', 'all'].includes(mode) ? withoutAccents(candidate).includes(withoutAccents(term)) : candidate.includes(term);
  });
}
