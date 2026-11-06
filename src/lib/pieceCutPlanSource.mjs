// Reads the attributes that the PCP CSV row states directly about a cut piece.
// Column S (index 18) is the optimiser grain lock. In lot 15995 it matched the
// Biesse CutList `Part.Grain` for 924 of 924 shared pieces, and every `Grain=1`
// part belongs to a material described by the exporter as "COM VEIO". A locked
// part keeps its first structured dimension (column F, CutList `L`) along the
// board length, which is the grain direction of a grained board.

const text = value => String(value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const number = value => Number(String(value ?? '').replace(',', '.'));

/**
 * Pattern palette. Colours are digital approximations chosen for each published
 * pattern name; they are not supplier colour data. A registered authorised
 * sample in the material catalogue always replaces them.
 */
export const PATTERN_PALETTE = [
  { key: 'itapua', match: /\bITAPUA\b/, name: 'Itapuã', grained: true, base: '#c8a47c', dark: '#a37b55', light: '#dcbf98' },
  { key: 'freijo', match: /\bFREIJO\b/, name: 'Freijó', grained: true, base: '#b98d61', dark: '#946843', light: '#cfa77d' },
  { key: 'nogueira-asti', match: /NOGUEIRA ASTI/, name: 'Nogueira Asti', grained: true, base: '#7b5538', dark: '#5a3b25', light: '#93694a' },
  { key: 'nogueira-florida', match: /NOGUEIRA FLORIDA/, name: 'Nogueira Flórida', grained: true, base: '#8b6243', dark: '#68452c', light: '#a37a58' },
  { key: 'nogueira', match: /\bNOGUEIRA\b/, name: 'Nogueira', grained: true, base: '#82593c', dark: '#5f3f28', light: '#9a7151' },
  { key: 'carvalho', match: /\bCARVALHO\b/, name: 'Carvalho', grained: true, base: '#b2906a', dark: '#8c6a47', light: '#c8a882' },
  { key: 'rovere', match: /\bROVERE\b/, name: 'Rovere', grained: true, base: '#8f6a4c', dark: '#6c4c33', light: '#a88264' },
  { key: 'off-white-suave', match: /OFF WHITE SUAVE/, name: 'Off White Suave', grained: false, base: '#e9e5dc' },
  { key: 'branco-diamante', match: /BRANCO DIAMANTE/, name: 'Branco Diamante', grained: false, base: '#f3f3f0' },
  { key: 'branco-texturizado', match: /BRANCO (?:TX|TEXTURIZADO)/, name: 'Branco Texturizado', grained: false, base: '#f0efeb' },
  { key: 'cinza-fossil', match: /CINZA FOSSIL/, name: 'Cinza Fóssil', grained: false, base: '#8f8c86' },
  { key: 'gianduia', match: /\bGIANDUIA\b/, name: 'Gianduia', grained: false, base: '#6d5546' },
  { key: 'verde-floresta', match: /VERDE FLORESTA/, name: 'Verde Floresta', grained: false, base: '#41594a' },
  { key: 'titanio', match: /\bTITANIO\b/, name: 'Titânio', grained: false, base: '#706f6b' },
  { key: 'palha', match: /\bPALHA\b/, name: 'Palha', grained: false, base: '#cfc3a7' },
  { key: 'mint', match: /\bMINT\b/, name: 'Mint', grained: false, base: '#abc9b9' },
  { key: 'rosa-infinito', match: /ROSA INFINITO/, name: 'Rosa Infinito', grained: false, base: '#d8b8b1' },
  { key: 'opala', match: /\bOPALA\b/, name: 'Opala', grained: false, base: '#ecebe6' },
];
const WOOD_WORDS = /\bEW\b|ESSENCIAL WOOD|\bWOOD\b|\bMADEIRAD|\bCUMARU\b|\bJEQUITIBA\b|\bALAMO\b|PAU FERRO|\bINHOTIM\b|\bCARVALHO\b|\bNOGUEIRA\b|\bFREIJO\b|\bROVERE\b|\bITAPUA\b/;

/** Board size stated in the material description, e.g. "2750X1840X6MM". */
export function boardSizeFromMaterial(material) {
  const match = /(\d{3,5}(?:[.,]\d+)?)\s*[X×]\s*(\d{3,5}(?:[.,]\d+)?)\s*[X×]\s*(\d{1,3}(?:[.,]\d+)?)\s*MM/i.exec(String(material ?? ''));
  if (!match) return null;
  const [length, width, thickness] = match.slice(1, 4).map(number);
  return [length, width, thickness].every(n => Number.isFinite(n) && n > 0) ? { length, width, thickness } : null;
}

/** Finish qualifiers stay in the identity: 2F, ULTRA, EW and RU are not merged away. */
export function materialPattern(material) {
  const value = text(material);
  if (!value) return null;
  const palette = PATTERN_PALETTE.find(item => item.match.test(value));
  const qualifiers = ['2F', 'ULTRA', 'EW', 'RU', 'SUAVE', 'SENSE', 'VELLUTO', 'TRAMA', 'ESSENCIAL', 'DESIGN'].filter(word => new RegExp(`\\b${word}\\b`).test(value));
  const wood = palette ? palette.grained : WOOD_WORDS.test(value);
  return {
    key: palette?.key || null,
    name: palette?.name || null,
    description: String(material).trim(),
    identity: value.replace(/\d{3,5}(?:[.,]\d+)?\s*X\s*\d{3,5}(?:[.,]\d+)?\s*X\s*\d{1,3}(?:[.,]\d+)?\s*MM/g, '').replace(/\s+/g, ' ').trim(),
    qualifiers,
    surface: wood ? 'wood' : 'plain',
    colors: palette ? { base: palette.base, dark: palette.dark || null, light: palette.light || null } : null,
    board: boardSizeFromMaterial(material),
  };
}

/**
 * Exact source row for the occurrence: same import batch and physical code.
 * Several matches are ambiguous and never resolved by picking the first one.
 */
export function exactCutPlanRow(piece, sources) {
  if (!piece?.pcp_import_batch_id || !piece?.traceability_code || !Array.isArray(sources)) return null;
  const rows = sources.filter(row => row?.batch_id === piece.pcp_import_batch_id && row?.barcode_normalized === piece.traceability_code && Array.isArray(row.raw_cells));
  return rows.length === 1 ? rows[0] : null;
}

/**
 * Attributes of one occurrence taken from its own CSV row. The CSV row is the
 * source; the stored structured dimensions remain authoritative for geometry.
 */
export function cutPlanAttributes(piece, row) {
  const cells = Array.isArray(row?.raw_cells) ? row.raw_cells : null;
  if (!cells || cells.length < 19) return null;
  const flag = String(cells[18] ?? '').trim();
  const material = String(cells[10] || piece?.material || '').trim();
  const pattern = materialPattern(material);
  const csvDimensions = [cells[5], cells[6], cells[7]].map(number);
  const registered = [piece?.width, piece?.height, piece?.thickness].map(Number);
  // Grain follows column F only while the stored first axis is still column F.
  const sameAxes = csvDimensions.every(Number.isFinite) && registered.every(Number.isFinite)
    && csvDimensions.every((value, axis) => Math.abs(value - registered[axis]) <= 0.1);
  const source = { name: 'CSV do PCP · coluna S (trava de veio do plano de corte)', file: 'pcp_import_rows', row: row.row_number ?? null, column: 'S', value: flag };
  let grain;
  if (flag === '1' && sameAxes) grain = { state: 'source', mode: 'longitudinal', angle: 0, axis: 'F', source };
  else if (flag === '1') grain = { state: 'conflict', mode: 'unknown', angle: null, axis: null, source, reason: 'Medidas cadastradas não seguem mais a ordem F/G/H do CSV.' };
  else if (flag === '0' && pattern?.surface === 'wood') grain = { state: 'free', mode: 'unknown', angle: null, axis: null, source, reason: 'Peça sem trava de veio no plano de corte; o otimizador pode girá-la.' };
  else if (flag === '0') grain = { state: 'source', mode: 'none', angle: null, axis: null, source };
  else grain = { state: 'unknown', mode: 'unknown', angle: null, axis: null, source, reason: 'Coluna S vazia ou com valor não reconhecido.' };
  return { material, pattern, grain, csvDimensions: sameAxes ? csvDimensions : null, programs: { a: String(cells[15] || '').trim() || null, b: String(cells[16] || '').trim() || null } };
}

export function grainLabel(grain) {
  if (!grain) return 'Sentido do veio não informado.';
  if (grain.state === 'validated') return grain.mode === 'none' ? 'Veio conferido · sem veio' : `Veio conferido · ${grain.angle}°`;
  if (grain.state === 'source' && grain.mode === 'longitudinal') return 'Veio ao longo do comprimento (C), conforme coluna S do CSV/plano de corte.';
  if (grain.state === 'source' && grain.mode === 'none') return 'Material sem veio, conforme CSV/plano de corte.';
  if (grain.state === 'free') return 'Veio sem trava no plano de corte: direção real não definida.';
  if (grain.state === 'conflict') return `Veio pendente: ${grain.reason}`;
  return 'Sentido do veio não informado.';
}
