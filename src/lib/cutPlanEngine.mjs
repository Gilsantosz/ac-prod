// Motor de plano de corte do LeoFlow (seccionadora): corte sempre passante, de borda a borda.
// Encaixa as peças de um material e espessura em chapas inteiras, com refilo, espessura da serra e
// sentido do veio, e mede aproveitamento, sobra que volta para o estoque e perda.
//
// É cálculo de planejamento (quantas chapas o lote pede). O plano que vai para a máquina continua
// sendo o do Promob; as medidas do PCP já são as de corte.
export const CUT_PLAN_VERSION = 2;

export const DEFAULT_CUT_SETTINGS = Object.freeze({
  kerf: 4.4,          // espessura da serra (mm)
  trim: 15,           // refilo em cada lado da chapa (mm)
  offcutLength: 600,  // sobra que vale guardar: medida mínima no comprimento (mm)
  offcutWidth: 300,   // ... e na largura (mm)
  sampleShare: 0.15,  // material que ocupa até esta fração de uma chapa sai de sobra do estoque
  iterations: 40,     // arranjos extras testados por material
});

const SOLID = /\b(BRANCO|OFF ?WHITE|PRETO|CINZA|AZUL|VERDE|ROSA|BLUSH|MARROM|HIBISCO|TITANIO|PEROLA|AMARELO|VERMELHO|BEGE|GRAFITE|CRU|QUALQUER COR)\b/;
const GRAINED = /\b(TRAMA|FREIJO|CARV(ALHO)?|NOGUEIRA|JEQUITIBA|PAU FERRO|IMBUIA|CEREJEIRA|LOURO|NATURAL|PURO|DESIGN|CUMARU|TECA|AMENDOA|RUSTICO|LINHO|LAMINA|MADEIRA)\b/;
const plain = (value) => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();

/** Só cor lisa pode girar na chapa. Na dúvida, respeita o veio: gasta um pouco mais, mas nunca sai peça atravessada. */
export function materialHasGrain(material) {
  const text = plain(material);
  return GRAINED.test(text) || !SOLID.test(text);
}

/** "SOBRA MAO AMIGA 2F": peça cortada de sobra, não consome chapa nova. */
export const cutsFromOffcut = (material) => /^SOBRA\b/.test(plain(material));

/** Formato da chapa no nome do material ("MDF ... 2750X1850X15MM"); padrão 2750 × 1850. */
export function sheetFormat(material) {
  const match = /(\d{3,4})\s*[X×]\s*(\d{3,4})\s*[X×]\s*\d{1,2}(?![\d])/i.exec(String(material ?? ''));
  const sides = match ? [Number(match[1]), Number(match[2])].sort((a, b) => b - a) : null;
  return sides && sides[0] >= 1000 && sides[0] <= 6000 && sides[1] >= 600 && sides[1] <= 3000
    ? { length: sides[0], width: sides[1], known: true } : { length: 2750, width: 1850, known: false };
}

const ORDERS = [
  (a, b) => b.length * b.width - a.length * a.width || b.length - a.length,
  (a, b) => b.length - a.length || b.width - a.width,
  (a, b) => b.width - a.width || b.length - a.length,
  (a, b) => Math.max(b.length, b.width) - Math.max(a.length, a.width) || Math.min(b.length, b.width) - Math.min(a.length, a.width),
  (a, b) => (b.length + b.width) - (a.length + a.width) || b.length - a.length,
];
const FITS = [
  (free, l, w) => free.l * free.w - l * w,                                  // menor área que sobra
  (free, l, w) => Math.min(free.l - l, free.w - w),                         // encosta no lado mais justo
  (free, l, w) => Math.max(free.l - l, free.w - w),
];
const SPLITS = [
  (free, l, w) => (free.l - l) <= (free.w - w),                             // corta deixando a maior faixa inteira
  (free, l, w) => (free.l - l) > (free.w - w),
  (free, l, w) => l * (free.w - w) <= w * (free.l - l),
  () => true,                                                               // faixas ao longo do comprimento
  () => false,                                                              // faixas atravessadas
];

function pack(pieces, usable, kerf, rotate, fit, split) {
  const sheets = [];
  const L = usable.length + kerf, W = usable.width + kerf;
  for (const piece of pieces) {
    let best = null;
    const options = rotate && piece.length !== piece.width ? [[piece.length, piece.width, false], [piece.width, piece.length, true]] : [[piece.length, piece.width, false]];
    for (let s = 0; s < sheets.length; s += 1) {
      const free = sheets[s].free;
      for (let f = 0; f < free.length; f += 1) {
        for (const [pl, pw, turned] of options) {
          const l = pl + kerf, w = pw + kerf;
          if (l > free[f].l + 1e-6 || w > free[f].w + 1e-6) continue;
          const score = fit(free[f], l, w);
          if (!best || score < best.score) best = { score, s, f, l, w, turned };
        }
      }
    }
    if (!best) {
      const option = options.find(([l, w]) => l + kerf <= L + 1e-6 && w + kerf <= W + 1e-6);
      if (!option) return null;
      sheets.push({ free: [{ x: 0, y: 0, l: L, w: W }], placed: [] });
      best = { s: sheets.length - 1, f: 0, l: option[0] + kerf, w: option[1] + kerf, turned: option[2] };
    }
    const sheet = sheets[best.s];
    const [free] = sheet.free.splice(best.f, 1);
    sheet.placed.push({ id: piece.id, x: free.x, y: free.y, length: best.l - kerf, width: best.w - kerf, turned: best.turned !== Boolean(piece.crossed) });
    // corte passante: o retângulo livre vira dois, nunca um "L"
    const right = { x: free.x + best.l, y: free.y, l: free.l - best.l, w: split(free, best.l, best.w) ? best.w : free.w };
    const top = { x: free.x, y: free.y + best.w, l: split(free, best.l, best.w) ? free.l : best.l, w: free.w - best.w };
    for (const rest of [right, top]) if (rest.l > kerf + 1 && rest.w > kerf + 1) sheet.free.push(rest);
  }
  return sheets;
}

const usedArea = (sheet) => sheet.placed.reduce((sum, p) => sum + p.length * p.width, 0);
const largestFree = (sheet) => sheet.free.reduce((max, f) => Math.max(max, f.l * f.w), 0);
/** Menos chapas; no empate, a chapa menos cheia fica o mais vazia possível, com a sobra num pedaço só. */
function better(a, b) {
  if (!b) return true;
  if (a.length !== b.length) return a.length < b.length;
  const emptiest = (sheets) => sheets.reduce((min, s) => Math.min(min, usedArea(s)), Infinity);
  const free = (sheets) => sheets.reduce((max, s) => Math.max(max, largestFree(s)), 0);
  const da = emptiest(a), db = emptiest(b);
  return Math.abs(da - db) > 1 ? da < db : free(a) > free(b) + 1;
}

// Gerador fixo: o mesmo lote dá sempre o mesmo plano.
function random(seed) {
  let state = seed >>> 0;
  return () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Plano de um material: pieces = [{ length (no sentido do comprimento/veio), width, quantity }], em mm. */
export function planMaterial({ material = '', pieces = [], settings = {} }) {
  const config = { ...DEFAULT_CUT_SETTINGS, ...settings };
  const sheet = sheetFormat(material);
  const grain = materialHasGrain(material);
  const usable = { length: sheet.length - 2 * config.trim, width: sheet.width - 2 * config.trim };
  const units = [], unmeasured = [], oversized = [];
  let crossed = 0;
  for (const row of pieces) {
    const length = Number(row.length), width = Number(row.width), quantity = Math.max(0, Math.trunc(Number(row.quantity ?? 1)));
    if (!(length > 0) || !(width > 0)) { if (quantity) unmeasured.push({ ...row, quantity }); continue; }
    const along = length <= usable.length && width <= usable.width, across = width <= usable.length && length <= usable.width;
    const fits = along || across;
    // Peça maior que a área útil, mas dentro da chapa: ocupa uma chapa inteira sem refilo desse lado.
    if (!fits) { if (quantity) oversized.push({ ...row, quantity, whole: length <= sheet.length && width <= sheet.width }); continue; }
    // Com veio, a peça que só cabe atravessada é cortada assim (não há outro jeito) e contada à parte.
    const turn = grain && !along;
    if (turn) crossed += quantity;
    for (let i = 0; i < quantity; i += 1) units.push(turn ? { id: row.id ?? units.length, length: width, width: length, crossed: true } : { id: row.id ?? units.length, length, width });
  }
  const base = { material, grain, sheet: { length: sheet.length, width: sheet.width, known: sheet.known }, pieces: units.length + oversized.reduce((n, r) => n + r.quantity, 0),
    unmeasured: unmeasured.reduce((n, r) => n + r.quantity, 0), oversized: oversized.reduce((n, r) => n + r.quantity, 0), crossed, fromOffcut: cutsFromOffcut(material) };
  const area = units.reduce((sum, p) => sum + p.length * p.width, 0) + oversized.reduce((sum, r) => sum + r.length * r.width * r.quantity, 0);
  const sheetArea = sheet.length * sheet.width;

  let best = null;
  if (units.length && !base.fromOffcut) {
    const attempt = (order, fit, split) => { const result = pack(order, usable, config.kerf, !grain, fit, split); if (result && better(result, best)) best = result; };
    const bound = Math.ceil(units.reduce((sum, p) => sum + (p.length + config.kerf) * (p.width + config.kerf), 0) / ((usable.length + config.kerf) * (usable.width + config.kerf)) - 1e-9);
    for (const order of ORDERS) { const sorted = [...units].sort(order); for (const fit of FITS) for (const split of SPLITS) attempt(sorted, fit, split); }
    // Pequenas trocas na ordem, enquanto ainda há como economizar uma chapa.
    const next = random(units.length * 7919 + Math.round(area) % 65521);
    const start = [...units].sort(ORDERS[0]);
    for (let i = 0; i < config.iterations && best.length > bound; i += 1) {
      const order = start.map((piece) => ({ piece, key: piece.length * piece.width * (0.75 + next() * 0.5) })).sort((a, b) => b.key - a.key).map((x) => x.piece);
      attempt(order, FITS[i % FITS.length], SPLITS[i % SPLITS.length]);
    }
  }
  const layouts = (best ?? []).map((s) => ({ used: usedArea(s), placed: s.placed,
    offcuts: s.free.map((f) => ({ x: f.x, y: f.y, length: f.l - config.kerf, width: f.w - config.kerf }))
      .filter((f) => f.length >= config.offcutLength && f.width >= config.offcutWidth) }))
    .sort((a, b) => b.used - a.used);
  const sheets = layouts.length + oversized.reduce((n, r) => n + r.quantity, 0);
  const offcutArea = layouts.reduce((sum, l) => sum + l.offcuts.reduce((n, f) => n + f.length * f.width, 0), 0);
  // Pouquíssima peça de um material (amostra de cor, 1 tampo): na prática sai de sobra do estoque, não de chapa nova.
  const small = !base.fromOffcut && sheets === 1 && area <= sheetArea * config.sampleShare;
  return { ...base, areaM2: area / 1e6, sheets: base.fromOffcut || small ? 0 : sheets, stockOffcut: base.fromOffcut || small,
    sheetAreaM2: sheetArea / 1e6, offcutM2: small || base.fromOffcut ? 0 : offcutArea / 1e6,
    scrapM2: small || base.fromOffcut ? 0 : Math.max(0, sheets * sheetArea - area - offcutArea) / 1e6,
    yield: !small && sheets ? area / (sheets * sheetArea) : null, layouts };
}

/** Plano do lote (ou de vários lotes juntos): rows = [{ material, thickness, length, width, quantity }]. */
export function planLot(rows = [], settings = {}) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify([String(row.material ?? '').trim(), Number(row.thickness) || 0]);
    if (!groups.has(key)) groups.set(key, { material: String(row.material ?? '').trim(), thickness: Number(row.thickness) || 0, pieces: [] });
    groups.get(key).pieces.push(row);
  }
  const materials = [...groups.values()].map((g) => ({ thickness: g.thickness, ...planMaterial({ material: g.material, pieces: g.pieces, settings }) }))
    .sort((a, b) => b.sheets - a.sheets || b.areaM2 - a.areaM2 || a.material.localeCompare(b.material, 'pt-BR'));
  const sum = (field) => materials.reduce((total, m) => total + (Number(m[field]) || 0), 0);
  const sheets = sum('sheets'), sheetArea = materials.reduce((t, m) => t + m.sheets * m.sheetAreaM2, 0);
  const cutArea = materials.reduce((t, m) => t + (m.stockOffcut ? 0 : m.areaM2), 0);
  return { version: CUT_PLAN_VERSION, settings: { ...DEFAULT_CUT_SETTINGS, ...settings }, pieces: sum('pieces'), sheets, areaM2: sum('areaM2'), offcutM2: sum('offcutM2'), scrapM2: sum('scrapM2'),
    yield: sheetArea ? cutArea / sheetArea : null, offcutShare: sheetArea ? sum('offcutM2') / sheetArea : null, scrapShare: sheetArea ? sum('scrapM2') / sheetArea : null,
    piecesPerSheet: sheets ? materials.reduce((t, m) => t + (m.stockOffcut ? 0 : m.pieces), 0) / sheets : null, stockOffcutPieces: materials.reduce((t, m) => t + (m.stockOffcut ? m.pieces : 0), 0),
    unmeasured: sum('unmeasured'), oversized: sum('oversized'), materials };
}
