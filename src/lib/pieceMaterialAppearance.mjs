const text = value => String(value ?? '').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
const usableColor = value => value && !/^(?:0+(?:[.,]0+)?|null|undefined|n\/?a|-)$/i.test(value);

/** A literal finish in a known board description, never a guessed color name. */
export function boardMaterialFinish(material) {
  const value = text(material);
  // Only the known PCP board pattern permits extracting a product finish.
  const match = /^(?:M\.?D\.?F\.?|M\.?D\.?P\.?)\s+(.+?)\s+\d+(?:[.,]\d+)?\s*[x×]\s*\d+(?:[.,]\d+)?(?:\s*[x×]\s*\d+(?:[.,]\d+)?)?/i.exec(value);
  if (!match) return '';
  return match[1].replace(/\s+[12]\s*F$/i, '').trim();
}

export function pieceMaterialAppearance(piece = {}) {
  const material = text(piece.material);
  const registered = text(piece.color);
  const cava = /^COR\s+(?:DA\s+)?CAVA\b\s*[:\-]?\s*/i.exec(registered);
  const cavaColor = cava ? registered.slice(cava[0].length).trim() : '';
  const explicitColor = !cava && usableColor(registered) ? registered : '';
  const fromMaterial = explicitColor ? '' : boardMaterialFinish(material);
  return {
    material: material || 'Não informado',
    color: explicitColor || fromMaterial || 'Não informada',
    colorSource: explicitColor ? 'cadastro' : fromMaterial ? 'material' : null,
    cavaColor,
  };
}
