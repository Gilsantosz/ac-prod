import { describe, expect, it } from 'vitest';
import { CUT_PLAN_VERSION, DEFAULT_CUT_SETTINGS, cutsFromOffcut, materialHasGrain, planLot, planMaterial, sheetFormat } from './cutPlanEngine.mjs';

const BRANCO = 'MDF BRANCO TX 2F 2750X1850X15MM', FREIJO = 'MDF FREIJO PURO 2F 2750X1850X18MM';
const lote = [
  { length: 2300, width: 580, quantity: 9 }, { length: 1200, width: 450, quantity: 14 }, { length: 890, width: 610, quantity: 21 },
  { length: 700, width: 300, quantity: 33 }, { length: 450, width: 120, quantity: 40 }, { length: 2720, width: 80, quantity: 6 },
];

/** Regras que todo plano tem que cumprir: todas as peças, dentro da área útil, sem sobrepor e com a serra entre elas. */
function check(plan, rows) {
  const { kerf, trim } = DEFAULT_CUT_SETTINGS;
  const L = plan.sheet.length - 2 * trim, W = plan.sheet.width - 2 * trim;
  const placed = plan.layouts.flatMap((sheet) => sheet.placed);
  expect(placed).toHaveLength(rows.reduce((n, r) => n + r.quantity, 0));
  const size = (p) => (p.turned ? `${p.width}x${p.length}` : `${p.length}x${p.width}`);
  const count = (list) => list.reduce((map, key) => ({ ...map, [key]: (map[key] ?? 0) + 1 }), {});
  expect(count(placed.map((p) => size({ ...p, length: Math.round(p.length), width: Math.round(p.width) })))).toEqual(count(rows.flatMap((r) => Array(r.quantity).fill(`${r.length}x${r.width}`))));
  for (const sheet of plan.layouts) {
    const boxes = [...sheet.placed, ...sheet.offcuts];
    boxes.forEach((a, i) => {
      expect(a.x >= 0 && a.y >= 0 && a.x + a.length <= L + 0.01 && a.y + a.width <= W + 0.01).toBe(true);
      for (const b of boxes.slice(i + 1)) {
        const apart = a.x + a.length + kerf <= b.x + 0.01 || b.x + b.length + kerf <= a.x + 0.01 || a.y + a.width + kerf <= b.y + 0.01 || b.y + b.width + kerf <= a.y + 0.01;
        expect(apart).toBe(true);
      }
    });
  }
}

describe('motor de plano de corte', () => {
  it('encaixa todas as peças na chapa, sem sobrepor e com a serra entre elas', () => {
    for (const material of [BRANCO, FREIJO]) check(planMaterial({ material, pieces: lote }), lote);
  });

  it('peça de madeira respeita o veio; cor lisa pode girar', () => {
    const pieces = [{ length: 600, width: 1300, quantity: 8 }];
    const veio = planMaterial({ material: FREIJO, pieces }), liso = planMaterial({ material: BRANCO, pieces });
    expect(veio.layouts.flatMap((s) => s.placed).every((p) => !p.turned && Math.round(p.length) === 600)).toBe(true);
    expect(liso.sheets).toBeLessThanOrEqual(veio.sheets);
    expect([veio.grain, liso.grain]).toEqual([true, false]);
    // Na dúvida, respeita o veio.
    expect(materialHasGrain('MDF COR NOVA DO CATALOGO')).toBe(true);
    expect(materialHasGrain('MDF GRAFITE TRAMA 2F')).toBe(true);
  });

  it('a área das chapas fecha: peças + sobra que volta + perda', () => {
    const plan = planLot([...lote.map((p) => ({ ...p, material: BRANCO, thickness: 15 })), ...lote.map((p) => ({ ...p, material: FREIJO, thickness: 18 }))]);
    expect(plan.version).toBe(CUT_PLAN_VERSION);
    expect(plan.materials).toHaveLength(2);
    for (const m of plan.materials) expect(m.areaM2 + m.offcutM2 + m.scrapM2).toBeCloseTo(m.sheets * m.sheetAreaM2, 6);
    expect(plan.yield + plan.offcutShare + plan.scrapShare).toBeCloseTo(1, 6);
    expect(plan.yield).toBeGreaterThan(0.7);
    expect(plan.pieces).toBe(246);
  });

  it('não gasta mais chapas do que uma peça por chapa nem menos do que a área pede', () => {
    const plan = planMaterial({ material: BRANCO, pieces: lote });
    const area = lote.reduce((n, p) => n + p.length * p.width * p.quantity, 0) / (2750 * 1850);
    expect(plan.sheets).toBeGreaterThanOrEqual(Math.ceil(area));
    expect(plan.sheets).toBeLessThanOrEqual(Math.ceil(area * 1.35));
  });

  it('o mesmo lote dá sempre o mesmo plano', () => {
    const rows = lote.map((p) => ({ ...p, material: BRANCO, thickness: 15 }));
    expect(planLot(rows)).toEqual(planLot(rows));
  });

  it('lê o formato da chapa no nome e usa 2750 × 1850 quando não há', () => {
    expect(sheetFormat('M.D.P. BRANCO TX 2750X1840X15MM')).toEqual({ length: 2750, width: 1840, known: true });
    expect(sheetFormat('MDF AZUL')).toEqual({ length: 2750, width: 1850, known: false });
  });

  it('peça de sobra ou amostra pequena não consome chapa nova', () => {
    expect(cutsFromOffcut('SOBRA MAO AMIGA 2F')).toBe(true);
    expect(planMaterial({ material: 'SOBRA MAO AMIGA 2F', pieces: [{ length: 600, width: 400, quantity: 3 }] })).toMatchObject({ sheets: 0, stockOffcut: true, pieces: 3 });
    expect(planMaterial({ material: BRANCO, pieces: [{ length: 600, width: 400, quantity: 1 }] })).toMatchObject({ sheets: 0, stockOffcut: true });
    expect(planMaterial({ material: BRANCO, pieces: [{ length: 1200, width: 900, quantity: 1 }] })).toMatchObject({ sheets: 1, stockOffcut: false });
  });

  it('peça de madeira que só cabe atravessada vai atravessada, em vez de ocupar uma chapa inteira', () => {
    const plan = planMaterial({ material: FREIJO, pieces: [{ length: 500, width: 2200, quantity: 6 }, { length: 900, width: 500, quantity: 2 }] });
    expect(plan).toMatchObject({ crossed: 6, oversized: 0, pieces: 8, sheets: 3 });
    expect(plan.layouts.flatMap((s) => s.placed).filter((p) => p.turned)).toHaveLength(6);
  });

  it('peça sem medida é contada à parte e peça maior que a área útil ocupa a chapa inteira', () => {
    const plan = planMaterial({ material: FREIJO, pieces: [{ length: 0, width: 500, quantity: 2 }, { length: 2750, width: 600, quantity: 1 }, { length: 2000, width: 600, quantity: 2 }] });
    expect(plan).toMatchObject({ unmeasured: 2, oversized: 1, pieces: 3, sheets: 2 });
  });
});
