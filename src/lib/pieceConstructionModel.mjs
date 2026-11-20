// Read-only composition. Source rows never become scans, routes or finished pieces.
const text = value => String(value ?? '').trim();
const fold = value => text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
const num = value => { const n = Number(text(value).replace(',', '.')); return Number.isFinite(n) && n > 0 ? n : null; };
const equal = (a, b) => a?.length === b?.length && a.every((n, i) => n === b[i]);
const axes = values => values.slice(0, 2).sort((a, b) => a - b);
export const CONSTRUCTION_FAMILIES = {
  gallardo: { label: 'Gallardo', expected: '6 + 15 = 21 mm', thickness: 21 },
  sorrento: { label: 'Sorrento', expected: '6 + 18 + 6 = 30 mm', thickness: 30 },
  tamburato: { label: 'Tamburato', expected: 'Duas capas de 6 mm e estrutura conforme o produto' },
};
export function constructionFamily(piece) {
  const value = fold([piece?.piece_name, piece?.description, piece?.source_description, piece?.piece_code, piece?.source_item_code].join(' '));
  if (/\bGALLARDO\b|\bGALZ(?:V|0[12])?\./.test(value)) return 'gallardo';
  if (/\bSORRENTO\b|\bSOR0[123]\./.test(value)) return 'sorrento';
  if (/\bTAMBURATO\b|\bTAMB01\./.test(value)) return 'tamburato';
  return null;
}
export function constructionRow(row) {
  const c = row?.raw_cells;
  if (!Array.isArray(c) || c.length < 32) return null;
  return { batch: row.batch_id, row: row.row_number, barcode: row.barcode_normalized,
    order: text(c[28]), project: text(c[1]), group: text(c[31]), item: text(c[13]), name: text(c[11]),
    dimensions: [c[5], c[6], c[7]].map(num), quantity: num(c[4]), material: text(c[10]),
    programA: text(c[15]), programB: text(c[16]), image: text(c[23]).split(/[\\/]/).pop() || '', route: text(c[26]) };
}
function productDimensions(piece, family, groups) {
  if (!piece?.is_documented_missing) {
    const d = [piece?.width, piece?.height, piece?.thickness].map(num);
    if (d.every(Boolean)) return d;
    const stored = [piece?.length, piece?.width, piece?.thickness].map(num);
    if (stored.every(Boolean)) return stored;
  }
  const expected = family === 'tamburato' ? groups.flatMap(g => g.rows.filter(r => /^TAMB/.test(r.item)).map(r => r.dimensions[2])) : [CONSTRUCTION_FAMILIES[family].thickness];
  const matches = [...text(piece?.source_description || piece?.piece_name || piece?.description)
    .matchAll(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)/gi)]
    .map(m => m.slice(1, 4).map(num)).filter(d => d.every(Boolean) && expected.includes(d[2]));
  const byDimensions = new Map();
  for (const d of matches) {
    const key = JSON.stringify([...axes(d), d[2]]);
    if (!byDimensions.has(key)) byDimensions.set(key, d);
  }
  const unique = [...byDimensions.values()];
  return unique.length === 1 ? unique[0] : null;
}
function describeGroup(group, family) {
  const rows = group.rows, mounted = rows.filter(r => family === 'tamburato' ? /^TAMB/.test(r.item) && r.dimensions[2] > 6
    : r.dimensions[2] === CONSTRUCTION_FAMILIES[family].thickness);
  const components = rows.filter(r => !mounted.includes(r));
  const six = components.filter(r => r.dimensions[2] === 6), middle = components.filter(r => r.dimensions[2] === (family === 'gallardo' ? 15 : 18));
  const count = items => items.reduce((n, r) => n + (r.quantity || 0), 0);
  const valid = components.length > 0 && components.every(r => r.dimensions.every(Boolean) && r.quantity)
    && components.every(r => equal(axes(r.dimensions), axes(components[0].dimensions)));
  let thickness = CONSTRUCTION_FAMILIES[family].thickness || mounted[0]?.dimensions[2] || null;
  let missing = '', complete = false, structure = null;
  if (family === 'gallardo' || family === 'sorrento') {
    const expectedSix = family === 'gallardo' ? 1 : 2;
    complete = valid && count(six) === expectedSix && count(middle) === 1
      && count(components) === expectedSix + 1;
    if (!complete) missing = family === 'sorrento' ? 'A composição de 30 mm exige duas capas de 6 mm e um componente de 18 mm. Confira os componentes ainda não identificados.'
      : 'A composição de 21 mm exige um componente de 6 mm e outro de 15 mm. Confira os componentes ainda não identificados.';
  } else {
    const material = mounted.length === 1 ? mounted[0].material : '';
    const board = [...material.matchAll(/\d+(?:[.,]\d+)?\s*[X×]\s*\d+(?:[.,]\d+)?\s*[X×]\s*(\d+(?:[.,]\d+)?)\s*MM/gi)].map(m => num(m[1]));
    if (mounted.length === 1 && board.length === 1 && board[0] + 12 === thickness) structure = board[0];
    complete = valid && count(six) === 2 && count(components) === 2 && mounted.length === 1 && Boolean(structure);
    missing = complete ? '' : 'Confira o produto final, as duas capas de 6 mm e a espessura da estrutura.';
  }
  if (!valid && components.length) missing = 'Os componentes possuem medidas ou quantidades divergentes. Confira a origem antes de associar o conjunto.';
  return { ...group, mounted, components, thickness, structure, complete, missing };
}
export function buildPieceConstruction(piece, sources = [], anchor = null) {
  const family = constructionFamily(piece);
  if (!family) return null;
  const order = text(piece.source_order_number || piece.order_number), batch = piece.pcp_import_batch_id;
  const grouped = new Map(), seen = new Set();
  for (const source of sources) {
    const r = constructionRow(source);
    if (!r || r.batch !== batch || r.order !== order) continue;
    const identity = `${r.batch}:${r.row}`;
    if (seen.has(identity)) throw new Error('Mais de uma origem para o mesmo componente. Atualize os detalhes.');
    seen.add(identity);
    const key = JSON.stringify([r.batch, r.order, r.project, r.group || `linha-${r.row}`]);
    if (!grouped.has(key)) grouped.set(key, { key, reference: r.group || 'Não informada', project: r.project, rows: [] });
    grouped.get(key).rows.push(r);
  }
  let groups = [...grouped.values()].map(g => describeGroup(g, family));
  const selected = constructionRow(anchor), item = text(piece.source_item_code || piece.piece_code);
  const dimensions = productDimensions(piece, family, groups);
  let match = 'none';
  if (selected) {
    groups = groups.filter(g => g.rows.some(r => r.row === selected.row && r.batch === selected.batch));
    match = groups.length ? 'source' : 'none';
  } else if (item && groups.some(g => g.rows.some(r => r.item === item))) {
    groups = groups.filter(g => g.rows.some(r => r.item === item)); match = 'item';
  } else if (dimensions) {
    groups = groups.filter(g => {
      const r = g.mounted[0] || g.components[0];
      if (!r?.dimensions.every(Boolean)) return false;
      const delta = axes(r.dimensions).map((n, i) => n - axes(dimensions)[i]);
      const isGlass = /\bVID(?:RO)?\b/i.test(piece.piece_name || '') || /GALZV/.test(item);
      if (isGlass !== g.rows.some(row => /\bVIDRO\b/i.test(row.name))) return false;
      return delta.every(n => n === 0) || delta.every(n => n === 20);
    });
    match = groups.length ? 'dimensions' : 'none';
  } else groups = [];
  const role = piece.is_documented_missing || Boolean(CONSTRUCTION_FAMILIES[family].thickness && dimensions?.[2] === CONSTRUCTION_FAMILIES[family].thickness)
    || family === 'tamburato' && /^TAMB/.test(item) ? 'Produto montado' : 'Componente separado';
  return { family, label: CONSTRUCTION_FAMILIES[family].label, expected: CONSTRUCTION_FAMILIES[family].expected,
    role, dimensions, match, ambiguous: groups.length > 1, groups };
}
