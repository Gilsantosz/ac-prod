import { describe, expect, it } from 'vitest';
import { buildPieceTechnicalGeometry, HANDLE_MATERIAL } from './pieceTechnicalGeometry.js';
import { describePiece, identityFacts, identityReferences } from './pieceIdentity.mjs';
import { pieceShape, shapeLayerPositions } from './pieceShape.mjs';
import { slabGeometryFor } from './pieceShapeMeshes';
import { technicalModelSignature } from './pieceTechnicalModel.mjs';

const piece = (description, dims, route, cava_color = '') => ({ id: 'p', pcp_import_batch_id: 'b', piece_name: description, width: dims[0], height: dims[1], thickness: dims[2], cut_plan: { description, route, cava_color } });
const shapeOf = (description, dims, route = '', operations = []) => pieceShape(describePiece(piece(description, dims, route), dims, operations), dims);
const cups = (face, ys = 21.5) => [100, 640].map((x, i) => ({ id: `c${i}`, type: 'hole', face, x, y: ys, diameter: 35, depth: 12.5 }));

function volume(geometry) {
  const p = geometry.attributes.position; let sum = 0;
  for (let i = 0; i < p.count; i += 3) {
    const [a, b, c] = [0, 1, 2].map(k => [p.getX(i + k), p.getY(i + k), p.getZ(i + k)]);
    sum += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
  }
  return sum;
}
const build = (description, dims, route, extra) => buildPieceTechnicalGeometry({ ...piece(description, dims, route), ...extra }, undefined);

describe('corte da cava e do chanfro', () => {
  it('Sorrento: abre 30 mm na face, puxa o fundo para dentro e deixa a aba de 5,5 mm', () => {
    const dims = [180, 900, 18], { geometry, issues } = build('FR DE GAV SORRENTO LINEAR BRANCO ULTRA', dims, 'CORTAR-BORDEAR-SORRENTO');
    expect(issues).toEqual([]);
    // Trapézio: (30 + 38) / 2 × 12,5 ao longo dos 900 mm.
    expect(180 * 900 * 18 - volume(geometry)).toBeCloseTo((30 + 38) / 2 * 12.5 * 900, -1);
    expect(geometry.groups.some(group => group.materialIndex === HANDLE_MATERIAL)).toBe(true);
    const box = geometry.boundingBox;
    expect([box.max.x, box.min.x, box.max.z, box.min.z].map(n => Math.round(n * 100) / 100)).toEqual([90, -90, 9, -9]);
  });

  it('Maranello: chanfro de 45° na borda curta (TOPO) com topo reto de 5,5 mm', () => {
    const dims = [742, 446.5, 18], { geometry, issues } = build('PTA INF DIR 2D MARANELLO TOPO GIANDUIA', dims, 'CORTAR-BORDEAR-FURAR-MARANELLO');
    expect(issues).toEqual([]);
    expect(742 * 446.5 * 18 - volume(geometry)).toBeCloseTo(12.5 * 12.5 / 2 * 446.5, -1);
  });

  it('o corte abre na face oposta aos canecos: a frente da porta', () => {
    expect(shapeOf('PTA INF DIR 2D SORRENTO LINEAR BRANCO', [742, 446, 18], 'CORTAR-BORDEAR-FURAR-SORRENTO', cups('A')).cuts[0]).toMatchObject({ face: 'Y+', side: 'B' });
    const guess = shapeOf('FR DE GAV SORRENTO LINEAR BRANCO', [180, 900, 18], 'CORTAR-BORDEAR-SORRENTO');
    expect(guess.cuts[0].side).toBe('A'); expect(guess.pending.join(' ')).toMatch(/face do corte/);
  });

  it('Sorrento 1100 corta só 1.100 mm e avisa que a altura não está provada', () => {
    const shape = shapeOf('PTA DORM ESQ 5D SORRENTO 1100 PAU FERRO', [2416, 496, 18], 'CORTAR-BORDEAR-FURAR-SORRENTO', cups('A'));
    expect(shape.cuts[0]).toMatchObject({ span: [658, 1758], full: false }); expect(shape.pending.join(' ')).toMatch(/altura em que a cava começa/);
  });

  it('meia cava e F458 seguem só marcadas: a seção delas não foi medida', () => {
    for (const name of ['FR DE GAV SORRENTO MEIA CAVA NOCE', 'DORM S/ DOB S/ FURA ESQ 5D SORRENTO F458 LINEAR ASTI']) {
      const described = describePiece(piece(name, [370, 900, 18], ''), [370, 900, 18], []);
      expect(pieceShape(described, [370, 900, 18])?.cuts || []).toEqual([]);
      expect(described.identity.pending.join(' ')).toMatch(/corte \(perfil\) da cava/);
    }
  });

  it('sem saber a borda não corta: porta com puxador na lateral e sem desenho', () => {
    const shape = shapeOf('PTA DORM ESQ 5D SORRENTO LINEAR PAU FERRO', [2416, 496, 18], 'CORTAR-BORDEAR-FURAR-SORRENTO');
    expect(shape.cuts).toEqual([]); expect(shape.pending.join(' ')).toMatch(/precisa do desenho/);
  });

  it('a chave da malha muda quando a descrição muda o corte', () => {
    const plain = piece('PAINEL GAVETA FR DE GAV BRANCO', [180, 900, 18], ''), cava = piece('FR DE GAV SORRENTO LINEAR BRANCO', [180, 900, 18], '');
    expect(technicalModelSignature(plain)).not.toBe(technicalModelSignature(cava));
  });
});

describe('portas com quadro e janela', () => {
  it('Treviso: janela vazada com quadro de 65 mm e palha', () => {
    const dims = [496, 996, 18], { geometry } = build('PORTA TREVISO PALHA NATURAL 496X996X18X996MM ITAPUA', dims, 'CORTAR-BORDEAR-USINAGEM');
    expect(geometry.userData.shapeIds).toEqual(['forma-janela']); expect(geometry.userData.appliedOperationIds).toEqual([]);
    expect(volume(geometry) / (496 * 996 * 18)).toBeCloseTo(1 - 366 * 866 / (496 * 996), 2);
    expect(shapeOf('PORTA TREVISO TECIDO CINZA', [2316, 659.75, 18]).infill.kind).toBe('tecido');
  });

  it('Gallardo Zero: a chapa de 6 é a moldura e a de 15 é o fundo liso', () => {
    const front = shapeOf('PAINEL GALLARDO ZERO 6MM 716X446X6X446MM', [716, 446, 6]), back = shapeOf('PAINEL GALLARDO ZERO 15MM 716X446X15X446MM', [716, 446, 15]);
    expect(front.windows).toHaveLength(1); expect(back.windows).toHaveLength(0);
    expect(front.layers.map(item => [item.thickness, Boolean(item.self)])).toEqual([[15, false], [6, true]]);
    expect(back.layers.find(item => item.self).thickness).toBe(15);
    expect(shapeOf('PAINEL GALLARDO ZERO VIDRO 15MM', [1196, 696, 15])).toMatchObject({ windows: [{ frame: 55 }], infill: { kind: 'vidro' } });
  });

  it('Gallardo: os miolos calculados batem com as linhas reais do PCP', () => {
    const { layers } = shapeOf('PORTA GALLARDO PAINEL 6MM 496X506X6X506MM FREIJO PURO', [516, 526, 6]);
    expect(layers.map(item => item.size)).toEqual([[516, 526], [392, 402], [366, 376], [516, 526]]);
    expect(Math.max(...layers.map(item => item.z0 + item.thickness))).toBe(21);
  });
});

describe('camadas', () => {
  const sums = [['TAMBURATO 1195X42X650', [1195, 650, 42], [6, 30, 6]], ['PIVOTANTE 2077X30X874', [2077, 874, 30], [6, 18, 6]], ['SEQUENZIATO 2425X30X817.5MM', [2425, 817.5, 30], [6, 18, 6]], ['TAMPO SUP ENGROSSURADO 1475X560X36X560MM', [1475, 560, 36], [18, 18]]];
  it.each(sums)('%s', (name, dims, thicknesses) => {
    const { layers } = shapeOf(name, dims);
    expect(layers.map(item => item.thickness)).toEqual(thicknesses);
    expect(Math.max(...layers.map(item => item.z0 + item.thickness))).toBe(dims[2]);
  });

  it('peça comum, medida fora do padrão e medida ausente não ganham camadas', () => {
    expect(shapeOf('LATERAL ESQ', [730, 460, 15])).toBeNull();
    expect(shapeOf('TAMBURATO', [1195, 650, 36])).toBeNull();
    expect(pieceShape(describePiece(piece('TAMBURATO', [1, 1, 1], ''), null, []), null)).toBeNull();
  });

  it('chapa que ainda vai ser prensada mostra a medida acabada', () => {
    const name = 'TAMPO SUP ENGROSSURADO 1475X560X18X560MM TITANIO TRAMA', dims = [1495, 580, 18], described = describePiece(piece(name, dims, 'CORTAR-BORDEAR'), dims, []), shape = pieceShape(described, dims);
    expect(shape.trim).toEqual([10, 10]);
    expect(identityReferences(described, dims, { shape }).find(item => item.key === 'trim').points[2].slice(0, 2)).toEqual([737.5, 280]);
    expect(Object.fromEntries(identityFacts(described, shape))['Medida acabada']).toBe('1475 × 560 mm');
    expect(shape.layers[0]).toMatchObject({ size: [1475, 560], tone: 'core' });
  });

  it('a peça da etiqueta fica parada e as vizinhas se afastam; o conjunto pronto abre dos dois lados', () => {
    const whole = shapeOf('TAMBURATO', [1195, 650, 42]).layers, sheet = shapeOf('CHAPA TAMBURATO 6MM', [1215, 670, 6]).layers;
    expect(shapeLayerPositions(whole, 100, 0)).toEqual([-18, 0, 18]); expect(shapeLayerPositions(whole, 100, 1)).toEqual([-118, 0, 118]);
    expect(shapeLayerPositions(sheet, 100, 0)).toEqual([-36, -18, 0]); expect(shapeLayerPositions(sheet, 100, 5)).toEqual([-236, -118, 0]);
  });

  it('as tiras do engrossurado são desenhadas só na volta', () => {
    const [strips, top] = shapeOf('TAMPO SUP ENGROSSURADO', [1475, 560, 36]).layers;
    expect(volume(slabGeometryFor(strips, [1475, 560, 36]))).toBeLessThan(volume(slabGeometryFor(top, [1475, 560, 36])) * .7);
  });
});
