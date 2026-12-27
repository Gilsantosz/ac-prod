import { describe, expect, it } from 'vitest';
import { physicalSidesRectangle, reconstructContour, rectangularDrawingFrame, squareContourCorners } from './pieceDrawingContour.mjs';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';
import { readPieceWithLibrary } from './woodworkingLibrary.mjs';

// Desenhos sintéticos no jeito do Promob: traço grosso (o entalhe raso fica mais estreito que o traço e
// a linha dele encosta na de baixo), entalhes de rodapé e a seta cheia da face de alinhamento.
function promobDrawing({ dims, scale, stroke, outline, arrowAt = null, extra = null }) {
  const pad = 40, width = Math.round(dims[0] * scale) + pad * 2, height = Math.round(dims[1] * scale) + pad * 2, mask = new Uint8Array(width * height);
  const pixel = ([x, y]) => [pad + x * scale, pad + (dims[1] - y) * scale];
  const paint = (inside, [x0, y0, x1, y1]) => {
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(height - 1, Math.ceil(y1)); y++)
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(width - 1, Math.ceil(x1)); x++) if (inside(x, y)) mask[y * width + x] = 1;
  };
  const half = stroke / 2;
  outline.forEach((p, i) => {
    const [ax, ay] = pixel(p), [bx, by] = pixel(outline[(i + 1) % outline.length]), horizontal = ay === by;
    const box = horizontal ? [Math.min(ax, bx) - half, ay - half, Math.max(ax, bx) + half, ay + half] : [ax - half, Math.min(ay, by) - half, ax + half, Math.max(ay, by) + half];
    paint((x, y) => x >= box[0] && x < box[2] && y >= box[1] && y < box[3], box);
  });
  if (arrowAt) {
    // Triângulo cheio apontando para cima, à esquerda e abaixo do canto, com a metade de cima sobre o
    // canto da peça (como o Promob desenha a face de alinhamento), e a letra "A" grudada embaixo.
    const [cx, cy] = pixel(arrowAt), corners = [[cx - 10, cy - 16], [cx - 40, cy + 30], [cx + 8, cy + 30]];
    const sign = (p, a, b) => (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
    const inside = (x, y) => { const d = [sign([x, y], corners[0], corners[1]), sign([x, y], corners[1], corners[2]), sign([x, y], corners[2], corners[0])]; return !(d.some(v => v < 0) && d.some(v => v > 0)); };
    paint(inside, [cx - 41, cy - 17, cx + 9, cy + 31]);
    paint((x, y) => Math.abs(x - (cx - 14)) >= 5 || y < cy + 34 || (y > cy + 37 && y < cy + 40), [cx - 24, cy + 30, cx - 4, cy + 46]);
  }
  extra?.({ paint, pixel, mask, width });
  return { width, height, mask };
}

// Lateral 800 × 660 com rodapé: entalhe de 47 × 25 no canto e passagem de 63 × 25 no meio.
const lateral = [[0, 0], [352, 0], [352, 25], [415, 25], [415, 0], [753, 0], [753, 25], [800, 25], [800, 660], [0, 660]];
const near = (path, expected, tolerance) => {
  expect(path).toHaveLength(expected.length);
  const start = path.findIndex(p => Math.hypot(p[0] - expected[0][0], p[1] - expected[0][1]) <= tolerance);
  expect(start).toBeGreaterThanOrEqual(0);
  const turn = [...path.slice(start), ...path.slice(0, start)], reversed = [turn[0], ...turn.slice(1).reverse()];
  const fits = list => list.every((p, i) => Math.hypot(p[0] - expected[i][0], p[1] - expected[i][1]) <= tolerance);
  expect(fits(turn) || fits(reversed), JSON.stringify(path)).toBe(true);
};

describe('contorno das laterais com rodapé', () => {
  it('seta da face de alinhamento no canto não estica a peça e os entalhes saem em canto vivo', () => {
    // Sem o recorte nos lados retos, a peça saía com 319 × 273 px em vez de 288 × 238, passava na
    // proporção e todos os furos ficavam fora do lugar.
    const image = promobDrawing({ dims: [800, 660, 15], scale: .36, stroke: 10, outline: lateral, arrowAt: [0, 0] });
    const result = reconstructContour(image, [800, 660, 15], { rectangularFrame: rectangularDrawingFrame(image) });
    expect(result.calibration.source_region).toMatchObject({ width: 288, height: 238 });
    expect(result.calibration.status).toBe('candidate');
    // Um pixel vale ~2,8 mm: tolerância de 2 pixels.
    near(result.profile.path, lateral, 6);
    expect(result.calibration.relative_aspect_error).toBeLessThan(.01);
  });

  it('sem a seta, o mesmo desenho dá o mesmo contorno', () => {
    const image = promobDrawing({ dims: [800, 660, 15], scale: .36, stroke: 10, outline: lateral });
    near(reconstructContour(image, [800, 660, 15], { rectangularFrame: rectangularDrawingFrame(image) }).profile.path, lateral, 6);
  });

  it('lados retos compridos cercam a peça; contorno curvo não tem retângulo', () => {
    const withSpur = [[10, 10], [110, 10], [110, 90], [10, 90], [10, 16], [4, 16], [4, 4], [10, 4]];
    expect(physicalSidesRectangle(withSpur)).toEqual({ x0: 10, x1: 110, y0: 10, y1: 90 });
    const arch = [[0, 0], [100, 0], [100, 50], ...Array.from({ length: 9 }, (_, i) => [50 + 50 * Math.cos(i * Math.PI / 8), 50 + 50 * Math.sin(i * Math.PI / 8)]), [0, 50]];
    expect(physicalSidesRectangle(arch)).toBeNull();
  });
});

describe('cantos vivos', () => {
  it('canto de dentro arredondado e canto de fora chanfrado viram canto vivo; curva grande fica', () => {
    const pixel = 2, inset = 2;
    // Entalhe 41 × 20 no canto de baixo à direita (dentro arredondado) e canto de cima à direita chanfrado.
    const shape = [[0, 0], [59, 0], [59, 13], [59, 15], [60, 17], [62, 19], [64, 20], [100, 20], [100, 196], [96, 200], [0, 200]];
    near(squareContourCorners(shape, { pixel, inset }), [[0, 0], [59, 0], [59, 20], [100, 20], [100, 200], [0, 200]], 1e-9);
    const rounded = [[0, 0], [100, 0], [100, 160], ...Array.from({ length: 5 }, (_, i) => [60 + 40 * Math.cos((i + 1) * Math.PI / 12), 160 + 40 * Math.sin((i + 1) * Math.PI / 12)]), [60, 200], [0, 200]];
    near(squareContourCorners(rounded, { pixel, inset }), rounded, 1e-9);
  });
});

describe('régua desenhada como barra cheia', () => {
  // Barra preta de 752 × 19 px para uma régua de 2720 × 30: a grossura não segue a escala.
  const bar = () => {
    const width = 800, height = 583, mask = new Uint8Array(width * height);
    for (let y = 295; y <= 313; y++) for (let x = y < 300 ? 54 : 48; x < 800; x++) mask[y * width + x] = 1;
    // Seta de veio grudada em cima da barra e uma letra com miolo (a que virava "contorno").
    for (let y = 289; y < 295; y++) for (let x = 380 + (295 - y) * 2; x < 420 - (295 - y) * 2; x++) mask[y * width + x] = 1;
    for (let y = 521; y < 564; y++) for (let x = 87; x < 123; x++) if (y < 526 || y > 558 || x < 92 || x > 117) mask[y * width + x] = 1;
    return { width, height, mask };
  };

  it('a barra comprida é a peça: comprimento pela barra, largura pelo PCP, sem marca inventada', () => {
    const result = reconstructContour(bar(), [2720, 30, 15]);
    expect(result).toMatchObject({ solid_bar: true, calibration: { status: 'candidate', rotation_degrees: 0 } });
    expect(result.profile.path).toEqual(expect.arrayContaining([[0, 0], [2720, 0], [2720, 30], [0, 30]].map(p => [expect.closeTo(p[0], 6), expect.closeTo(p[1], 6)])));
    expect(result.calibration.mm_per_pixel[0]).toBeCloseTo(2720 / 752, 6);
    const drawing = reconstructDrawing(bar(), null, [2720, 30, 15]);
    expect(drawing.annotations).toEqual([]);
    expect(drawing.reason).toMatch(/barra cheia/);
  });

  it('peça larga nunca vira barra: a proporção diferente continua recusada', () => {
    expect(reconstructContour(bar(), [800, 400, 15]).calibration.reason).toBe('Proporção do desenho diverge das medidas do PCP.');
  });
});

describe('régua com o canto recortado', () => {
  it('a letra grudada no canto não derruba a moldura: a régua é lida na proporção certa', () => {
    // Régua 1500 × 80 com traço de 10 px: as 4 primeiras fileiras da linha de cima começam 6 px depois
    // do lado esquerdo e um "<" encosta no lado (como o Promob desenha). Sem a moldura a peça saía com a
    // grossura do traço a mais na altura (752 × 50 px em vez de 740 × 40) e era recusada.
    const image = promobDrawing({ dims: [1500, 80, 15], scale: .5, stroke: 10, outline: [[0, 0], [1500, 0], [1500, 80], [0, 80]], extra: ({ mask, width, pixel, paint }) => {
      const [x0, y0] = pixel([0, 80]);
      for (let y = Math.floor(y0 - 5); y < y0 - 1; y++) for (let x = Math.floor(x0 - 5); x < x0 + 1; x++) mask[y * width + x] = 0;
      paint((x, y) => Math.abs(y - (y0 + 20)) <= 12 - (x - (x0 - 16)) && x >= x0 - 16, [x0 - 16, y0 + 8, x0 - 4, y0 + 32]);
    } });
    const drawing = reconstructDrawing(image, null, [1500, 80, 15]);
    expect(drawing.calibration.status).toBe('candidate');
    expect(drawing.calibration.mm_per_pixel[0] / drawing.calibration.mm_per_pixel[1]).toBeCloseTo(1, 1);
  });

  it('rebaixo raso em quase toda a largura não vira moldura de uma fileira só', () => {
    // A única fileira cheia é o encontro da linha do rebaixo com a de baixo: uma faixa bem mais fina que
    // as outras. Ajustar o contorno nela deixaria o rebaixo com a metade da profundidade.
    const recess = [[0, 0], [40, 0], [40, 25], [760, 25], [760, 0], [800, 0], [800, 660], [0, 660]];
    expect(rectangularDrawingFrame(promobDrawing({ dims: [800, 660, 15], scale: .36, stroke: 10, outline: recess }))).toBeNull();
  });
});

describe('porta com perfil puxador', () => {
  // Porta 552 × 376,5: o Promob desenha a chapa sem os 32 mm do perfil e marca o lado do perfil com um
  // traço bem grosso. Canecos de dobradiça a 90 mm de cada ponta da porta inteira.
  const door = () => promobDrawing({ dims: [552, 376.5, 18], scale: 1 / 1.4, stroke: 6, outline: [[0, 0], [520, 0], [520, 376.5], [0, 376.5]], extra: ({ paint, pixel }) => {
    const [bx] = pixel([520, 0]), [, top] = pixel([0, 376.5]), [, bottom] = pixel([0, 0]);
    paint((x, y) => x >= bx - 13 && x < bx + 13, [bx - 13, top - 3, bx + 13, bottom + 3]);
    for (const along of [90, 462]) {
      const [cx, cy] = pixel([along, 21.5]), r = 17.5 / 1.4;
      paint((x, y) => { const d = Math.hypot(x - cx, y - cy); return d <= r + 2 && d >= r - 2; }, [cx - r - 3, cy - r - 3, cx + r + 3, cy + r + 3]);
    }
  } });

  it('a peça sai com a medida do PCP, a falta fica do lado grosso e a escala é uma só', () => {
    const drawing = reconstructDrawing(door(), null, [552, 376.5, 18]);
    expect(drawing.calibration.status).toBe('candidate');
    expect(drawing.profile_side).toMatchObject({ side: 'right' });
    expect(drawing.profile_side.gap_mm).toBeGreaterThan(25);
    expect(drawing.profile_side.gap_mm).toBeLessThan(40);
    expect(drawing.calibration.mm_per_pixel[0] / drawing.calibration.mm_per_pixel[1]).toBeCloseTo(1, 1);
    expect(drawing.reason).toMatch(/perfil puxador/);
    // Os furos ficam medidos do lado fino: 90 mm de cada ponta da porta inteira.
    const cups = drawing.holes.map(h => [h.x, h.y]).sort((a, b) => a[0] - b[0]);
    expect(cups).toHaveLength(2);
    expect(cups[0][0]).toBeCloseTo(90, -1); expect(cups[1][0]).toBeCloseTo(462, -1);
    expect(cups[0][1]).toBeCloseTo(21.5, -1);
  });

  it('a biblioteca põe caneco Ø35 nos dois círculos da porta', () => {
    const drawing = reconstructDrawing(door(), null, [552, 376.5, 18]);
    const library = readPieceWithLibrary({ id: 'p', piece_name: 'PTA INF ESQ 2D MODELO TOPO', width: 552, height: 376.5, thickness: 18, pcp_import_batch_id: 'b', drawing_reconstruction: drawing });
    expect(library.models.map(model => [model.id, model.count])).toEqual([['dobradica', 2]]);
    expect(library.pending).toBe(0);
  });
});

describe('quadro de dentro (moldura de 6 mm da Gallardo)', () => {
  const dims = [816, 406, 6], outline = [[0, 0], [816, 0], [816, 406], [0, 406]];
  const inner = (x0, y0, x1, y1) => ({ paint, pixel }) => {
    const [ax, by] = pixel([x0, y0]), [bx, ay] = pixel([x1, y1]);
    paint((x, y) => x >= ax - 2 && x < bx + 2 && y >= ay - 2 && y < by + 2 && !(x >= ax + 2 && x < bx - 2 && y >= ay + 2 && y < by - 2), [ax - 3, ay - 3, bx + 3, by + 3]);
  };
  const cells = name => { const raw = Array(34).fill(''); raw[5] = '816'; raw[6] = '406'; raw[7] = '6'; raw[11] = name; return raw; };
  const read = (extra, name = 'PAINEL GALLARDO LEGER 6MM 816X406X6X406MM') => reconstructDrawing(promobDrawing({ dims, scale: .8, stroke: 4, outline, extra }), cells(name), dims);

  it('mede a moldura igual nos quatro lados, com erro de até 2 mm', () => {
    const { inner_frame: frame } = read(inner(70, 70, 746, 336));
    expect(frame.width_mm).toBeGreaterThan(68); expect(frame.width_mm).toBeLessThan(72);
    expect(Math.max(...Object.values(frame.margins_mm)) - Math.min(...Object.values(frame.margins_mm))).toBeLessThan(3);
  });
  it('chapa lisa e recorte fora do centro não são quadro', () => {
    expect(read(null).inner_frame ?? null).toBeNull();
    expect(read(inner(70, 70, 500, 200)).inner_frame ?? null).toBeNull();
  });
});
