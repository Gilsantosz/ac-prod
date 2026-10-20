const clean = value => String(value ?? '').trim();
const owns = (value, key) => Object.prototype.hasOwnProperty.call(value || {}, key);

/** P/Q are programs. N and product_code identify the item, never a program. */
export function pieceMachining(piece = {}, source) {
  const imported = source?.normalized_payload || {};
  const cells = [source?.raw_cells, imported.raw_cells].find(value => Array.isArray(value) && value.length >= 17);
  let a, b, origin;
  if (cells) {
    a = cells[15]; b = cells[16]; origin = 'pcp:P/Q';
  } else if (owns(imported, 'machiningSideA') || owns(imported, 'machiningSideB')) {
    a = imported.machiningSideA; b = imported.machiningSideB; origin = imported.machiningSource || 'pcp:P/Q';
  } else if (owns(piece, 'machining_side_a') || owns(piece, 'machining_side_b')) {
    a = piece.machining_side_a; b = piece.machining_side_b; origin = piece.machining_source || 'registered';
  } else {
    // Compatibility with explicit program fields; never guess from item IDs.
    return { machiningSideA: '', machiningSideB: '', machiningCode: clean(piece.machining_code), machiningSource: 'registered' };
  }
  a = clean(a); b = clean(b);
  return { machiningSideA: a, machiningSideB: b, machiningCode: a || b, machiningSource: origin };
}

export function pieceMachiningText(piece, source) {
  const { machiningSideA: a, machiningSideB: b, machiningCode } = pieceMachining(piece, source);
  return [a && `A: ${a}`, b && `B: ${b}`].filter(Boolean).join(' · ') || machiningCode;
}
