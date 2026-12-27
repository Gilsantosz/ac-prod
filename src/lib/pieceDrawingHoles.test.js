import { describe, expect, it } from 'vitest';
import { drawingEdgeFaces, estimateDrawingHoles, maskFromVector } from './pieceDrawingHoles.mjs';

// Synthetic Promob-like drawing: outline, two filled dots near the ends, grain arrows in the middle.
function drawing({ width = 480, height = 120, frame = { x: 30, y: 40, w: 420, h: 46 }, dots = [[40, 63], [440, 63]], radius = 4, arrows = true } = {}) {
  const mask = new Uint8Array(width * height);
  const set = (x, y) => { if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1; };
  for (let x = frame.x; x < frame.x + frame.w; x++) for (let t = 0; t < 3; t++) { set(x, frame.y + t); set(x, frame.y + frame.h - 1 - t); }
  for (let y = frame.y; y < frame.y + frame.h; y++) for (let t = 0; t < 3; t++) { set(frame.x + t, y); set(frame.x + frame.w - 1 - t, y); }
  for (const [cx, cy] of dots) for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) if (x * x + y * y <= radius * radius) set(cx + x, cy + y);
  if (arrows) for (let i = 0; i < 6; i++) { set(230 + i, 63 - i); set(230 + i, 63 + i); set(238 + i, 63 - i); set(238 + i, 63 + i); }
  // Vector as the label tracer stores it: one rectangle per ink run.
  const rects = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) { let end = x; while (end + 1 < width && mask[y * width + end + 1]) end++; rects.push([x, y, end - x + 1, 1]); x = end; }
  return { width, height, rects };
}
const row = ['', '', '', '', '', '744', '80', '15'];

describe('estimateDrawingHoles', () => {
  it('rebuilds the binary image from the stored vector', () => {
    const image = maskFromVector({ width: 4, height: 2, rects: [[1, 0, 2, 2]] });
    expect([...image.mask]).toEqual([0, 1, 1, 0, 0, 1, 1, 0]);
  });
  it('retains source coordinates after the lossless PCP vector removes outer whitespace',()=>{
    const vector={...drawing(),origin:[24,17],source_width:530,source_height:160};
    const result=estimateDrawingHoles(vector,row,[744,80,15],{source:{hash:'source-revision',row_number:10}});
    const source=result.holes[0].source;
    expect(source.hash).toBe('source-revision');expect(source.vector_origin).toEqual([24,17]);
    expect(source.original_pixel_region.x).toBe(source.pixel_region.x+24);
    expect(source.original_pixel_region.y).toBe(source.pixel_region.y+17);
  });

  it('places the drawn dots on face A in millimetres and ignores the grain arrows', () => {
    const result = estimateDrawingHoles(drawing(), row, [744, 80, 15]);
    expect(result.holes).toHaveLength(2);
    const [left, right] = [...result.holes].sort((a, b) => a.x - b.x);
    expect(left.face).toBeNull(); expect(left.display_face).toBe('A'); expect(left.diameter).toBeNull();
    expect(left.estimated).toBe(true);
    expect(left.x).toBeGreaterThan(14); expect(left.x).toBeLessThan(22);
    expect(right.x).toBeGreaterThan(722); expect(right.x).toBeLessThan(730);
    expect(left.y).toBeGreaterThan(36); expect(left.y).toBeLessThan(44);
    expect(left.depth).toBeNull();
  });

  it('reports why nothing was placed', () => {
    expect(estimateDrawingHoles(drawing({ dots: [] }), row, [744, 80, 15]).holes).toEqual([]);
    expect(estimateDrawingHoles(drawing(), row, [300, 300, 15]).reason).toMatch(/Proporção|orientação|Contorno/);
    expect(estimateDrawingHoles(null, row, [744, 80, 15]).reason).toMatch(/Desenho/);
  });
});

describe('círculos vazados e fita de borda do desenho', () => {
  // Hinge cup drawn as a ring overlapping the outline, with two screw-hole loops.
  function ringDrawing() {
    const width = 480, height = 200, frame = { x: 30, y: 40, w: 420, h: 130 }, mask = new Uint8Array(width * height);
    const set = (x, y) => { if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1; };
    for (let x = frame.x; x < frame.x + frame.w; x++) for (let t = 0; t < 3; t++) { set(x, frame.y + t); set(x, frame.y + frame.h - 1 - t); }
    for (let y = frame.y; y < frame.y + frame.h; y++) for (let t = 0; t < 3; t++) { set(frame.x + t, y); set(frame.x + frame.w - 1 - t, y); }
    const ring = (cx, cy, inner, outer) => { for (let y = -outer; y <= outer; y++) for (let x = -outer; x <= outer; x++) { const d = x * x + y * y; if (d <= outer * outer && d > inner * inner) set(cx + x, cy + y); } };
    ring(100, 52, 7, 12); ring(80, 56, 3, 5); ring(120, 56, 3, 5);
    const rects = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) { let end = x; while (end + 1 < width && mask[y * width + end + 1]) end++; rects.push([x, y, end - x + 1, 1]); x = end; }
    return { width, height, rects };
  }
  it('reads hollow circles touching the outline, such as a hinge cup and its screw holes', () => {
    const result = estimateDrawingHoles(ringDrawing(), ['', '', '', '', '', '646', '200', '18'], [646, 200, 18]);
    const sorted = [...result.holes].sort((a, b) => b.source.pixel_region.width - a.source.pixel_region.width);
    expect(result.holes).toHaveLength(3);
    expect(sorted.every(hole => hole.diameter === null && hole.depth === null)).toBe(true);
    expect(sorted[0].source.kind).toBe('raster_circle');
    expect(sorted[0].source.pixel_region.width).toBeGreaterThan(sorted[1].source.pixel_region.width);
  });
  it('maps the drawing sides to the piece edges by the drawing axis', () => {
    expect(drawingEdgeFaces(['top', 'left'], 0)).toEqual(['Y+', 'X-']);
    expect(drawingEdgeFaces(['top', 'bottom', 'left', 'right'], 1)).toEqual(['X-', 'X+', 'Y-', 'Y+']);
    expect(drawingEdgeFaces(['top', 'left'], 0, 180)).toEqual(['Y-', 'X+']);
    expect(drawingEdgeFaces(['top'], null)).toEqual([]);
  });
});

describe('furos que o 3D deixava de mostrar', () => {
  // Long piece: 2.700 mm across 600 px. A dot 37 mm from the end lies ~8 px inside the outline,
  // inside the old 2% margin (9 px) that discarded it.
  it('keeps holes close to the edge of long pieces', () => {
    const frame = { x: 20, y: 30, w: 600, h: 100 };
    const result = estimateDrawingHoles(drawing({ width: 660, height: 170, frame, dots: [[30, 80], [609, 80], [320, 38]], radius: 3, arrows: false }),
      ['', '', '', '', '', '2700', '450', '18'], [2700, 450, 18]);
    expect(result.holes).toHaveLength(3);
    const xs = result.holes.map(h => h.x).sort((a, b) => a - b);
    expect(xs[0]).toBeLessThan(80); expect(xs[2]).toBeGreaterThan(2620);
  });

  it('reads tiny dots rasterized as solid squares', () => {
    const base = drawing({ dots: [] });
    const rects = [...base.rects, ...[0, 1, 2, 3].map(dy => [60, 60 + dy, 4, 1]), ...[0, 1, 2, 3].map(dy => [400, 60 + dy, 4, 1])];
    expect(estimateDrawingHoles({ ...base, rects }, row, [744, 80, 15]).holes).toHaveLength(2);
  });

  it('finds a dot hidden under the grain arrow and does not invent one under an empty arrow', () => {
    // Seta do veio (traço de 3 px com ponta) passando por cima do furo do meio.
    const arrow = base => {
      const rects = [...base.rects];
      for (let t = -1; t <= 1; t++) rects.push([180, 63 + t, 141, 1]);
      for (let i = 0; i < 6; i++) rects.push([320 - i, 63 - i, 1, 1], [320 - i, 63 + i, 1, 1]);
      return { ...base, rects };
    };
    const covered = estimateDrawingHoles(arrow(drawing({ dots: [[100, 63], [240, 63], [380, 63]], arrows: false })), row, [744, 80, 15]);
    expect(covered.holes).toHaveLength(3);
    const middle = [...covered.holes].sort((a, b) => a.x - b.x)[1];
    expect(middle.source.kind).toBe('raster_covered_center');
    expect(middle.x).toBeGreaterThan(360); expect(middle.x).toBeLessThan(386);
    expect(estimateDrawingHoles(arrow(drawing({ dots: [[100, 63], [380, 63]], arrows: false })), row, [744, 80, 15]).holes).toHaveLength(2);
  });

  it('splits two touching dots into two holes', () => {
    const result = estimateDrawingHoles(drawing({ dots: [[100, 63], [108, 63]], radius: 4, arrows: false }), row, [744, 80, 15]);
    expect(result.holes).toHaveLength(2);
    const [a, b] = [...result.holes].sort((p, q) => p.x - q.x);
    expect(b.x - a.x).toBeGreaterThan(10); expect(b.x - a.x).toBeLessThan(18);
  });
});

describe('pegboard com a última fileira sob a moldura', () => {
  // Como o PAINEL ESPECIAL PEGBOARD 3 DIR 1086.7X2200X25MM: moldura grossa, pontos com miolo
  // branco, 26 × 13 furos a cada 80 mm, a fileira de baixo meio coberta pela moldura, a seta do
  // veio por cima dos furos do meio e a seta "A" da face de alinhamento cruzando o lado esquerdo.
  const dims = [2200, 1086.69, 25], k = .2675, stroke = 9, left = 89.5, top = 95, radius = 5;
  const px = ([x, y]) => [left + x * k, top + (dims[1] - y) * k];
  function pegboard({ arrow = true, clippedRow = true } = {}) {
    const width = 727, height = 522, mask = new Uint8Array(width * height);
    const set = (x, y) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1; };
    const right = left + dims[0] * k, bottom = top + dims[1] * k, half = (stroke - 1) / 2;
    for (let y = top - half; y <= bottom + half; y++) for (let x = left - half; x <= right + half; x++)
      if (x <= left + half || x >= right - half || y <= top + half || y >= bottom - half) set(x, y);
    const dot = (cx, cy) => {
      for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) if (x * x + y * y <= radius * radius + 1) set(cx + x, cy + y);
      for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) mask[Math.round(cy + y) * width + Math.round(cx + x)] = 0;
    };
    for (let row = clippedRow ? 0 : 1; row < 13; row++) for (let col = 0; col < 26; col++) dot(...px([100 + col * 80, 15.6 + row * 80]));
    if (arrow) {
      // Seta do veio ">>>": traços grossos em diagonal sobre os furos do meio.
      const [ax, ay] = px([900, 540]);
      for (let chevron = 0; chevron < 3; chevron++) for (let t = 0; t <= 14; t++) for (let w = 0; w < 3; w++) {
        set(ax + chevron * 22 + t + w, ay - 14 + t); set(ax + chevron * 22 + t + w, ay + 14 - t);
      }
    }
    // Seta da face de alinhamento: triângulo cheio atravessando a moldura esquerda.
    for (let y = 0; y <= 20; y++) for (let x = 0; x <= 20 - Math.abs(y - 10) * 2; x++) set(left - 14 + x, top + 200 + y);
    const rects = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) { let end = x; while (end + 1 < width && mask[y * width + end + 1]) end++; rects.push([x, y, end - x + 1, 1]); x = end; }
    return { width, height, rects };
  }
  const cells = ['', '', '', '', '', '2200', '1086,7', '25'];

  it('lê o contorno retangular, todos os 338 furos e a fileira cortada como furos de face', () => {
    const result = estimateDrawingHoles(pegboard(), cells, dims);
    expect(result.calibration.status).toBe('candidate');
    expect(result.profile.path).toHaveLength(4);
    expect(result.holes).toHaveLength(338);
    // Nem furo de topo, nem traço: a moldura e as setas não viram usinagem.
    expect(result.annotations.filter(a => a.edge_mark || a.type !== 'hole')).toEqual([]);
    const bottom = result.holes.filter(h => h.source.kind === 'raster_clipped_center');
    expect(bottom).toHaveLength(26);
    expect(bottom.every(h => h.y > 0 && h.y < 40)).toBe(true);
    // Cada furo da grade aparece uma vez: 26 colunas × 13 fileiras.
    const columns = new Set(result.holes.map(h => Math.round(h.x / 80))), rows = new Set(result.holes.map(h => Math.round((h.y - 15.6) / 80)));
    expect([columns.size, rows.size]).toEqual([26, 13]);
  });

  it('não inventa furo: sem pontos na fileira de baixo, ela não aparece', () => {
    const result = estimateDrawingHoles(pegboard({ clippedRow: false }), cells, dims);
    expect(result.holes).toHaveLength(312);
    expect(result.holes.some(h => h.source.kind === 'raster_clipped_center')).toBe(false);
  });

  it('a medida do PCP com uma casa (1086,7) confere com o cadastro (1086,69)', () => {
    expect(estimateDrawingHoles(pegboard(), cells, dims).calibration.dimension_conflicts).toEqual([]);
    const conflict = estimateDrawingHoles(pegboard(), ['', '', '', '', '', '2200', '1090', '25'], dims);
    expect(conflict.calibration.status).toBe('conflict');
  });
});

describe('setas do veio por cima dos furos do pegboard', () => {
  // Como o PAINEL PTA PEGBOARD 1723 × 359,3: as setas "<< >>" finas passam por cima dos pontos e
  // grudam neles num borrão só; o ponto come a ponta ou parte da perna de algumas setas.
  const dims = [2200, 1086.69, 25], k = .2675, stroke = 9, left = 89.5, top = 95, radius = 5;
  const px = ([x, y]) => [left + x * k, top + (dims[1] - y) * k];
  function pegboard(marks) {
    const width = 727, height = 522, mask = new Uint8Array(width * height);
    const set = (x, y) => { x = Math.round(x); y = Math.round(y); if (x >= 0 && y >= 0 && x < width && y < height) mask[y * width + x] = 1; };
    const right = left + dims[0] * k, bottom = top + dims[1] * k, half = (stroke - 1) / 2;
    for (let y = top - half; y <= bottom + half; y++) for (let x = left - half; x <= right + half; x++)
      if (x <= left + half || x >= right - half || y <= top + half || y >= bottom - half) set(x, y);
    for (let row = 1; row < 13; row++) for (let col = 0; col < 26; col++) {
      const [cx, cy] = px([100 + col * 80, 15.6 + row * 80]);
      for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) if (x * x + y * y <= radius * radius + 1) set(cx + x, cy + y);
    }
    const [ax, ay] = px([1060, 575.6]), s = 7;
    const leg = (x0, y0, x1, y1) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 2); for (let i = 0; i <= n; i++) for (let t = 0; t < 2; t++) set(x0 + (x1 - x0) * i / n + t, y0 + (y1 - y0) * i / n); };
    const tips = { '<': [[-s, 0], [s, -s], [s, s]], '>': [[s, 0], [-s, -s], [-s, s]], '^': [[0, -s], [-s, s], [s, s]], v: [[0, s], [-s, -s], [s, -s]] };
    const chevron = (cx, cy, d) => { const [[tx, ty], ...ends] = tips[d]; for (const [ex, ey] of ends) leg(cx + tx, cy + ty, cx + ex, cy + ey); };
    if (marks === 'deitadas') ['<', '<', '>', '>'].forEach((d, i) => chevron(ax - 33 + i * 18 + (i > 1 ? 8 : 0), ay, d));
    if (marks === 'em pé') ['^', '^', 'v', 'v'].forEach((d, i) => chevron(ax, ay - 33 + i * 18 + (i > 1 ? 8 : 0), d));
    if (marks === 'traço') leg(ax - 40, ay - 1, ax + 40, ay - 1);
    if (marks === 'diagonal') leg(ax - 40, ay - 20, ax + 40, ay + 20);
    const rects = [];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (mask[y * width + x]) { let end = x; while (end + 1 < width && mask[y * width + end + 1]) end++; rects.push([x, y, end - x + 1, 1]); x = end; }
    return { width, height, rects };
  }
  const read = marks => estimateDrawingHoles(pegboard(marks), ['', '', '', '', '', '2200', '1086,7', '25'], dims);

  it('lê as setas grudadas nos furos e o sentido do veio', () => {
    const lying = read('deitadas');
    expect(lying.grain).toMatchObject({ mode: 'longitudinal', axis: 'F', glyphs: '<< >>' });
    const standing = read('em pé');
    expect(standing.grain).toMatchObject({ mode: 'transverse', axis: 'G', glyphs: '^^ vv' });
    // As setas não mudam a furação: os 312 furos da grade, nenhum a mais nem fora da grade.
    for (const result of [lying, standing]) {
      expect(result.holes).toHaveLength(312);
      expect(result.holes.every(h => Math.abs((h.x - 100) / 80 - Math.round((h.x - 100) / 80)) < .1 && Math.abs((h.y - 15.6) / 80 - Math.round((h.y - 15.6) / 80)) < .1)).toBe(true);
    }
  });

  it('não inventa seta: grade limpa, traço reto ou diagonal sobre os furos ficam sem veio', () => {
    for (const marks of [null, 'traço', 'diagonal']) {
      const result = read(marks);
      expect(result.grain).toBeNull();
      expect(result.holes).toHaveLength(312);
    }
  });
});
