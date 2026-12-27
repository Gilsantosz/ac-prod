import { describe, expect, it } from 'vitest';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';
import { withWoodworkingLibrary } from './woodworkingLibrary.mjs';

const PEN = 11;
/** Desenho na caneta fixa de 11 px do Promob: contorno, linhas (mm) e pontos de furo. */
function drawing([length, width], { lines = [], holes = [] } = {}) {
  const k = 740 / Math.max(length, width), left = 60, top = 120, w = Math.ceil(length * k + 160), h = Math.ceil(top + width * k + 120), mask = new Uint8Array(w * h);
  const box = (x0, y0, x1, y1) => { for (let y = Math.max(0, Math.round(y0)); y < Math.min(h, Math.round(y1)); y++) for (let x = Math.max(0, Math.round(x0)); x < Math.min(w, Math.round(x1)); x++) mask[y * w + x] = 1; };
  const line = ([ax, ay], [bx, by]) => { const p = [left + Math.min(ax, bx) * k, top + (width - Math.max(ay, by)) * k], q = [left + Math.max(ax, bx) * k, top + (width - Math.min(ay, by)) * k]; box(p[0] - PEN / 2, p[1] - PEN / 2, q[0] + PEN / 2, q[1] + PEN / 2); };
  const corners = [[0, 0], [length, 0], [length, width], [0, width]];
  corners.forEach((corner, i) => line(corner, corners[(i + 1) % 4])); lines.forEach(([a, b]) => line(a, b));
  for (const [x, y] of holes) { const cx = left + x * k, cy = top + (width - y) * k, radius = 2.5 * k + PEN / 2; for (let py = Math.floor(cy - radius); py <= cy + radius; py++) for (let px = Math.floor(cx - radius); px <= cx + radius; px++) if (Math.hypot(px - cx, py - cy) <= radius) mask[py * w + px] = 1; }
  return { width: w, height: h, mask };
}
const groove = ([length], y0, y1) => [[[0, y0], [length, y0]], [[0, y1], [length, y1]]];
function read(name, dims, marks, route) {
  const row = Array(33).fill(''); Object.assign(row, { 5: String(dims[0]), 6: String(dims[1]), 7: String(dims[2]), 11: name, 26: route });
  const result = reconstructDrawing(drawing(dims, marks), row, dims);
  const piece = { id: 'p', pcp_import_batch_id: 'b', piece_name: name, description: name, width: dims[0], height: dims[1], length: dims[0], thickness: dims[2], drawing_reconstruction: result, drawing_holes: result };
  return { result, operations: withWoodworkingLibrary(piece, undefined)?.operations || [] };
}
const slots = operations => operations.filter(op => op.type === 'slot').map(op => ({ centre: op.path[0][1], width: op.width }));

describe('rasgos do desenho', () => {
  it('canal que encosta na borda é o canal, não a faixa entre ele e a borda', () => {
    const { operations } = read('LATERAL GAVETA', [500, 152, 15], { lines: groove([500], 14, 20.5) }, 'CORTAR-BORDEAR-CANAL-FURAR');
    expect(operations.filter(op => op.type === 'pocket')).toEqual([]);
    const [slot, ...others] = slots(operations); expect(others).toEqual([]);
    expect(Math.abs(slot.centre - 17.25)).toBeLessThan(1); expect(Math.abs(slot.width - 6.5)).toBeLessThan(1);
  });

  it.each([[[985, 970, 15]], [[2255, 630, 15]], [[1160, 450, 15]]])('canal que some na borda grossa sai da rota do PCP e não desloca os furos: %j', dims => {
    const holes = [[60, 100], [60, dims[1] - 60]], { result, operations } = read('LATERAL ESQUERDA', dims, { lines: groove(dims, 14, 20.5), holes }, 'CORTAR-BORDEAR-CANAL-FURAR');
    const [slot] = slots(operations), pixel = Math.max(...result.calibration.mm_per_pixel);
    expect(Math.abs(slot.centre - 17.25)).toBeLessThan(1.5 * pixel); expect(slot.width).toBeCloseTo(6.5, 1);
    expect(operations.find(op => op.type === 'slot').source.defaults.join()).toMatch(/largura 6,5/);
    for (const [x, y] of holes) expect(result.holes.some(hole => Math.hypot(hole.x - x, hole.y - y) < 1.5 * pixel)).toBe(true);
  });

  it('sem canal na rota, a borda grossa não vira rasgo', () => {
    const { operations } = read('LATERAL ESQUERDA', [985, 970, 15], { lines: groove([985], 14, 20.5) }, 'CORTAR-BORDEAR-FURAR');
    expect(slots(operations)).toEqual([]);
  });

  it('dois rasgos próximos não trocam de par', () => {
    const { operations } = read('PAINEL', [600, 300, 18], { lines: [...groove([600], 100, 112), ...groove([600], 130, 142)] }, 'CORTAR-BORDEAR-USINAGEM');
    const centres = slots(operations).map(slot => slot.centre).sort((a, b) => a - b);
    expect(centres).toHaveLength(2); expect(Math.abs(centres[0] - 106)).toBeLessThan(1); expect(Math.abs(centres[1] - 136)).toBeLessThan(1);
  });

  it('recorte pequeno em lateral alta é lido', () => {
    const dims = [2321, 540, 15], [x, y] = [700, 200], box = [[[x, y], [x + 150, y]], [[x + 150, y], [x + 150, y + 80]], [[x + 150, y + 80], [x, y + 80]], [[x, y + 80], [x, y]]];
    const pocket = read('LATERAL DIREITA', dims, { lines: box }, 'CORTAR-BORDEAR-FURAR-USINAGEM').operations.find(op => op.type === 'pocket');
    expect(pocket.through).toBe(true); expect(Math.min(...pocket.path.map(p => p[0]))).toBeGreaterThan(695); expect(Math.max(...pocket.path.map(p => p[0]))).toBeLessThan(855);
  });
});
