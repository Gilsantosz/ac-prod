// Reads the attributes that the PCP CSV row states directly about a cut piece.
// Column S (index 18) is the optimiser grain lock. In lot 15995 it matched the
// Biesse CutList `Part.Grain` for 924 of 924 shared pieces, and every `Grain=1`
// part belongs to a material described by the exporter as "COM VEIO". A locked
// part keeps its first structured dimension (column F, CutList `L`) along the
// board length, which is the grain direction of a grained board.

import { DURATEX_CATALOG, DURATEX_PATTERNS } from './duratexCatalogPalette.mjs';
import { physicalTraceabilityCode } from './pieceTraceability.mjs';

const text = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
const number = value => Number(String(value ?? '').replace(',', '.'));

/**
 * Fallback for names absent from the supplier catalogue (generic families or
 * discontinued names). These colours are visual approximations only.
 */
export const PATTERN_PALETTE = [
  { key: 'branco-texturizado', match: /BRANCO (?:TX|TEXTURIZADO)/, name: 'Branco Texturizado', grained: false, base: '#f0efeb' },
  { key: 'nogueira', match: /\bNOGUEIRA\b/, name: 'Nogueira', grained: true, base: '#82593c', dark: '#5f3f28', light: '#9a7151' },
  { key: 'carvalho', match: /\bCARVALHO\b/, name: 'Carvalho', grained: true, base: '#b2906a', dark: '#8c6a47', light: '#c8a882' },
  { key: 'rovere', match: /\bROVERE\b/, name: 'Rovere', grained: true, base: '#8f6a4c', dark: '#6c4c33', light: '#a88264' },
];
const WOOD_WORDS = /\bEW\b|ESSENCIAL WOOD|\bWOOD\b|\bMADEIRAD|\bCUMARU\b|\bJEQUITIBA\b|\bALAMO\b|PAU FERRO|\bINHOTIM\b|\bCARVALHO\b|\bNOGUEIRA\b|\bFREIJO\b|\bROVERE\b|\bITAPUA\b/;

/** Board size stated in the material description, e.g. "2750X1840X6MM". */
export function boardSizeFromMaterial(material) {
  const match = /(\d{3,5}(?:[.,]\d+)?)\s*[X×]\s*(\d{3,5}(?:[.,]\d+)?)\s*[X×]\s*(\d{1,3}(?:[.,]\d+)?)\s*MM/i.exec(String(material ?? ''));
  if (!match) return null;
  const [length, width, thickness] = match.slice(1, 4).map(number);
  return [length, width, thickness].every(n => Number.isFinite(n) && n > 0) ? { length, width, thickness } : null;
}

// O PCP abrevia (e às vezes erra) o nome da cor: "NOG CAIENA", "CARV DIAN", "BCO DIAMANTE", "NOGUEIRA BOURBOUN".
const ABBREVIATIONS = [[/\bNOG\b/g, 'NOGUEIRA'], [/\bCARV\b/g, 'CARVALHO'], [/\bCZA\b/g, 'CINZA'], [/\bPTO\b/g, 'PRETO'], [/\bNATU\b/g, 'NATURAL'], [/\bBOURBOUN\b/g, 'BOURBON'], [/\b(?:BCO|BR|BANCO|BARNCO|BRACO)\b(?= (?:ARTICO|DIAMANTE|TX))/g, 'BRANCO']];
/** Nome por extenso da cor da frente. "GIANDUIA PURO/BCO" é Gianduia na frente e branco no verso. */
const spelledOut = value => ABBREVIATIONS.reduce((out, [from, to]) => out.replace(from, to), value.replace(/\s*\/\s*B(?:CO|RANCO)\b.*$/, '')).replace(/\s+/g, ' ');

/** Finish qualifiers stay in the identity: 2F, ULTRA, EW and RU are not merged away. */
export function materialPattern(material) {
  const original = text(material);
  if (!original) return null;
  const value = spelledOut(original);
  const catalog = DURATEX_PATTERNS.find(item => new RegExp(`(?:^|\\s)${item.key}(?:\\s|$)`).test(value));
  const palette = catalog ? null : PATTERN_PALETTE.find(item => item.match.test(value));
  const qualifiers = ['2F', 'ULTRA', 'EW', 'RU', 'SUAVE', 'SENSE', 'VELLUTO', 'TRAMA', 'ESSENCIAL', 'DESIGN'].filter(word => new RegExp(`\\b${word}\\b`).test(value));
  const wood = catalog ? catalog.surface === 'wood' : palette ? palette.grained : WOOD_WORDS.test(value);
  const colors = catalog ? { base: catalog.base, dark: catalog.dark, light: catalog.light } : palette ? { base: palette.base, dark: palette.dark || null, light: palette.light || null } : null;
  return {
    key: catalog ? catalog.key.toLowerCase().replace(/\s+/g, '-') : palette?.key || null,
    name: catalog?.name || palette?.name || null,
    description: String(material).trim(),
    identity: original.replace(/\d{3,5}(?:[.,]\d+)?\s*X\s*\d{3,5}(?:[.,]\d+)?\s*X\s*\d{1,3}(?:[.,]\d+)?\s*MM/g, '').replace(/\s+/g, ' ').trim(),
    qualifiers,
    surface: wood ? 'wood' : 'plain',
    colors,
    colorSource: catalog ? { name: DURATEX_CATALOG.name, page: catalog.page, line: catalog.line } : null,
    board: boardSizeFromMaterial(material),
  };
}

/**
 * Acabamento que se vê na peça. No tamburato a linha do PCP traz o MDF cru do
 * miolo; a cor das chapas coladas está no fim da descrição ("… 42X350MM ITAPUA").
 */
export function finishPattern(material, description) {
  const own = materialPattern(material);
  if (!/(?:^|\s)CRU(?:\s|$)/.test(text(material))) return { pattern: own, core: false };
  const face = materialPattern(description);
  return face?.key ? { pattern: face, core: true } : { pattern: own, core: false };
}

/**
 * Exact source row for the occurrence: same import batch and physical code.
 * Several matches are ambiguous and never resolved by picking the first one.
 */
export function exactCutPlanRow(piece, sources) {
  const code = physicalTraceabilityCode(piece);
  if (!piece?.pcp_import_batch_id || !code || !Array.isArray(sources)) return null;
  const rows = sources.filter(row => row?.batch_id === piece.pcp_import_batch_id && row?.barcode_normalized === code && Array.isArray(row.raw_cells));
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
  const { pattern, core } = finishPattern(material, cells[11]);
  const csvDimensions = [cells[5], cells[6], cells[7]].map(number);
  const registered = [piece?.width, piece?.height, piece?.thickness].map(Number);
  // Grain follows column F only while the stored first axis is still column F.
  const sameAxes = csvDimensions.every(Number.isFinite) && registered.every(Number.isFinite)
    && csvDimensions.every((value, axis) => Math.abs(value - registered[axis]) <= 0.1);
  const source = { name: 'CSV do PCP · coluna S (trava de veio do plano de corte)', file: 'pcp_import_rows', row: row.row_number ?? null, column: 'S', value: flag };
  let grain;
  if (flag === '1' && sameAxes) grain = { state: 'source', mode: 'longitudinal', angle: 0, axis: 'F', source };
  else if (flag === '1') grain = { state: 'conflict', mode: 'unknown', angle: null, axis: null, source, reason: 'Medidas cadastradas não seguem mais a ordem F/G/H do CSV.' };
  else if (flag === '0' && core && pattern?.surface === 'wood') grain = { state: 'unknown', mode: 'unknown', angle: null, axis: null, source, reason: 'A linha do PCP é do miolo cru; o veio é o das chapas coladas nele.' };
  else if (flag === '0' && pattern?.surface === 'wood') grain = { state: 'free', mode: 'unknown', angle: null, axis: null, source, reason: 'Peça sem trava de veio no plano de corte; o otimizador pode girá-la.' };
  else if (flag === '0') grain = { state: 'source', mode: 'none', angle: null, axis: null, source };
  else grain = { state: 'unknown', mode: 'unknown', angle: null, axis: null, source, reason: 'Coluna S vazia ou com valor não reconhecido.' };
  // Column AA is the production route; BORDEAR states that edge banding is applied (sides not stated).
  const edgeBanded = /\bBORDEAR\b/i.test(String(cells[26] ?? ''));
  return { material, pattern, grain, edgeBanded, csvDimensions: sameAxes ? csvDimensions : null, programs: { a: String(cells[15] || '').trim() || null, b: String(cells[16] || '').trim() || null },
    // Descrição do item (L), rota (AA) e cor da cava (V): dizem o que a peça é (pieceIdentity.mjs).
    description: String(cells[11] ?? '').trim() || null, route: String(cells[26] ?? '').trim() || null, cava_color: String(cells[21] ?? '').trim() || null };
}

export function grainLabel(grain) {
  if (!grain) return 'Sentido do veio não informado.';
  if (grain.state === 'validated') return grain.mode === 'none' ? 'Veio conferido · sem veio' : `Veio conferido · ${grain.angle}°`;
  if (grain.state === 'source' && grain.source?.kind === 'drawing_grain_arrows')
    return `Veio ${grain.mode === 'transverse' ? 'na largura (L)' : 'ao longo do comprimento (C)'}, pelas setas do desenho do PCP (${grain.glyphs || 'setas'}).`;
  if (grain.state === 'source' && grain.mode === 'longitudinal') return 'Veio ao longo do comprimento (C), conforme coluna S do CSV/plano de corte.';
  if (grain.state === 'source' && grain.mode === 'none') return 'Material sem veio, conforme CSV/plano de corte.';
  if (grain.state === 'free') return 'Veio sem trava no plano de corte: direção real não definida.';
  if (grain.state === 'conflict') return `Veio pendente: ${grain.reason}`;
  return 'Sentido do veio não informado.';
}
