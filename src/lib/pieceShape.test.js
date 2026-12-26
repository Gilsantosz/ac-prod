import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import { buildPieceTechnicalGeometry, CURVE_MATERIAL, HANDLE_MATERIAL } from './pieceTechnicalGeometry.js';
import { curvedEdges, hasCurvedProfile } from './pieceCurve.mjs';
import { pieceOutline } from './pieceOutline';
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

  // Produção, 26/12/2026: é por trás que se puxa. No PCP o chanfro sai no programa A, junto com os canecos.
  it('o chanfro do Maranello fica atrás da porta, na mesma face dos canecos', () => {
    const route = 'CORTAR-BORDEAR-FURAR-MARANELLO', dims = [742, 446.5, 18], name = 'PTA INF DIR 2D MARANELLO TOPO GIANDUIA';
    expect(shapeOf(name, dims, route, cups('A')).cuts[0]).toMatchObject({ kind: 'chanfro', side: 'A' });
    expect(shapeOf(name, dims, route, cups('B')).cuts[0]).toMatchObject({ kind: 'chanfro', side: 'B' });
    const described = describePiece(piece(name, dims, route), dims, cups('A'));
    expect(identityReferences(described, dims, { shape: pieceShape(described, dims) }).find(item => item.key === 'handle').label).toMatch(/^Puxador Maranello, atrás da porta/);
    const drawer = shapeOf('FR DE GAV DIR 2D MARANELLO LONGO OFF WHITE', [152, 586, 18], 'CORTAR-BORDEAR-MARANELLO');
    expect(drawer.cuts[0].side).toBe('A'); expect(drawer.pending).toEqual([]); expect(Object.fromEntries(drawer.facts)['Corte do puxador']).toMatch(/atrás da porta/);
  });

  it('o corte abre na face oposta aos canecos: a frente da porta', () => {
    expect(shapeOf('PTA DORM DIR 2D SORRENTO LINEAR BRANCO', [742, 446, 18], 'CORTAR-BORDEAR-FURAR-SORRENTO', cups('A')).cuts[0]).toMatchObject({ face: 'Y+', side: 'B' });
    const guess = shapeOf('FR DE GAV SORRENTO LINEAR BRANCO', [180, 900, 18], 'CORTAR-BORDEAR-SORRENTO');
    expect(guess.cuts[0].side).toBe('A'); expect(guess.pending.join(' ')).toMatch(/face do corte/);
  });

  it('Sorrento 1100 corta só 1.100 mm e avisa que a altura não está provada', () => {
    const shape = shapeOf('PTA DORM ESQ 5D SORRENTO 1100 PAU FERRO', [2416, 496, 18], 'CORTAR-BORDEAR-FURAR-SORRENTO', cups('A'));
    expect(shape.cuts[0]).toMatchObject({ span: [658, 1758] }); expect(shape.pending.join(' ')).toMatch(/inteira ou só de 1100 mm.*duas laterais/);
  });

  it('F458 segue só marcada: o formato dela ainda não foi explicado', () => {
    const dims = [2106, 820, 18], described = describePiece(piece('DORM S/ DOB S/ FURA ESQ 5D SORRENTO F458 LINEAR ASTI', dims, ''), dims, []);
    expect(pieceShape(described, dims)?.cuts || []).toEqual([]);
    expect(described.identity.pending.join(' ')).toMatch(/corte \(perfil\) da cava/);
  });

  // Foto das portas prontas: porta de baixo abre por cima; a de cima, por baixo; a alta, pela lateral.
  it.each([['PTA INF DIR 2D SORRENTO LINEAR AZUL', [716, 346.5, 18], 'X+'], ['PTA INF DIR 2D SORRENTO LINEAR NAZCA', [296, 661.5, 18], 'X+'], ['PTA SUP ESQ 2D SORRENTO LINEAR CINZA', [696, 311.5, 18], 'X-'], ['PTA DORM DIR 5D SORRENTO LINEAR CINZA', [2416, 496, 18], 'Y+']])('cava inteira: %s', (name, dims, face) => {
    const [cut] = shapeOf(name, dims, 'CORTAR-BORDEAR-FURAR-SORRENTO', cups('A')).cuts;
    expect(cut).toMatchObject({ face, side: 'B', span: [0, face[0] === 'X' ? dims[1] : dims[0]] });
  });

  it('meia cava: metade da largura, do lado oposto às dobradiças', () => {
    const name = 'PTA INF DIR 2D SORRENTO MEIA CAVA AURORA TRAMA', dims = [656, 346.5, 18], route = 'CORTAR-BORDEAR-FURAR-SORRENTO';
    expect(shapeOf(name, dims, route, cups('A')).cuts[0]).toMatchObject({ face: 'X+', side: 'B', span: [173.25, 346.5] });
    const right = shapeOf(name, dims, route, cups('A', 346.5 - 21.5));
    expect(right.cuts[0].span).toEqual([0, 173.25]); expect(right.pending.join(' ')).not.toMatch(/lado em que a meia cava/);
    expect(shapeOf(name, dims, route).pending.join(' ')).toMatch(/precisa das dobradiças do desenho/);
    expect(shapeOf('PTA SUP DIR 2D SORRENTO MEIA CAVA CINZA', [596, 296, 18], route, cups('A')).cuts[0].face).toBe('X-');
    expect(shapeOf('FR DE GAV SORRENTO MEIA CAVA ITAPUA', [171.5, 456, 18], 'CORTAR-BORDEAR-SORRENTO').pending.join(' ')).toMatch(/peça direita e a esquerda/);
  });

  it('a ficha chama a borda pelo que se vê na porta em pé', () => {
    const dims = [656, 346.5, 18], described = describePiece(piece('PTA INF DIR 2D SORRENTO MEIA CAVA AURORA TRAMA', dims, 'CORTAR-BORDEAR-FURAR-SORRENTO'), dims, cups('A')), facts = Object.fromEntries(identityFacts(described, pieceShape(described, dims)));
    expect(facts.Cava).toMatch(/borda de cima \(X\+\) · pela posição da porta/); expect(facts.Dobradiças).toMatch(/lateral direita da face A/);
    expect(identityReferences(described, dims, { shape: pieceShape(described, dims) })[0]).toMatchObject({ label: 'Meia cava', dashed: false });
  });

  it('porta superior sem dobradiças lidas: a cava de baixo é regra confirmada, não estimativa', () => {
    const dims = [696, 311.5, 18], described = describePiece(piece('PTA SUP ESQ 2D SORRENTO LINEAR CINZA', dims, 'CORTAR-BORDEAR-FURAR-SORRENTO'), dims, []), shape = pieceShape(described, dims);
    expect(Object.fromEntries(identityFacts(described, shape)).Cava).toMatch(/borda de baixo \(X−\) · pela posição da porta/);
    expect(identityReferences(described, dims, { shape }).find(item => item.key === 'handle')).toMatchObject({ dashed: false });
  });

  it('meia cava: o sólido perde metade do corte, com o canto da fresa arredondado', () => {
    const dims = [356, 696, 18], { geometry, issues } = build('FR DE GAV SORRENTO MEIA CAVA VERDE FLORESTA', dims, 'CORTAR-BORDEAR-SORRENTO');
    expect(issues).toEqual([]);
    const removed = 356 * 696 * 18 - volume(geometry), straight = (30 + 38) / 2 * 12.5 * 348, corner = (1 - Math.PI / 4) * 36 * 12.5;
    expect(removed).toBeLessThan(straight - corner * .8); expect(removed).toBeGreaterThan(straight - corner * 1.4);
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

// Recorte passante confirmado, como o que vem do desenho.
const cutout = path => ({ schema_version: 1, state: 'validated', validation: { validated: true }, frame: { confirmed: true, source: 'desenho' }, operations: [{ id: 'p1', type: 'pocket', face: 'A', path, depth: 18, through: true, state: 'validated', source: 'desenho', confirmed: { face: true, path: true, width: true, depth: true, through: true, end_style: true } }] });

describe('portas com quadro e janela', () => {
  it('um recorte de outra coisa não apaga a janela; a janela do desenho substitui a da regra e recebe a palha', () => {
    const treviso = piece('PORTA TREVISO PALHA NATURAL 496X996X18X996MM ITAPUA', [496, 996, 18], 'CORTAR-BORDEAR-USINAGEM');
    const other = buildPieceTechnicalGeometry(treviso, cutout([[10, 10], [40, 10], [40, 40], [10, 40]]));
    expect(other.appliedOperationIds).toEqual(['p1']); expect(other.geometry.userData.shapeIds).toEqual(['forma-janela']);
    expect(other.geometry.userData.windowRects).toEqual([[65, 65, 431, 931]]);
    const own = buildPieceTechnicalGeometry(treviso, cutout([[80, 80], [416, 80], [416, 916], [80, 916]]));
    expect(own.appliedOperationIds).toEqual(['p1']); expect(own.geometry.userData.shapeIds).toEqual([]);
    expect(own.geometry.userData.windowRects).toEqual([[80, 80, 416, 916]]);
  });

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

describe('porta pivotante', () => {
  it.each([['PIVOTANTE 2147X30X719MM 2147X719X30X719MM ITAPUA', [2147, 719, 30], 259.5, 1073.5], ['CHAPA PIVOTANTE 6MM 2111X740X6X740MM PADRAO', [2131, 760, 6], 270, 1055.5]])('o pivô fica a 100 mm de uma das laterais da porta pronta: %s', (name, dims, across, reach) => {
    const described = describePiece(piece(name, dims, ''), dims, []), shape = pieceShape(described, dims), pivots = identityReferences(described, dims, { shape }).filter(item => item.key.startsWith('pivot'));
    // O lado depende da abertura, que o PCP não traz: os dois possíveis, tracejados.
    expect(pivots.map(item => [item.dashed, ...item.points.map(point => point.slice(0, 2))])).toEqual([[true, [-reach, -across], [reach, -across]], [true, [-reach, across], [reach, across]]]);
    expect(Object.fromEntries(identityFacts(described, shape))).toMatchObject({ Pivô: expect.stringMatching(/^a 100 mm da lateral, em cima e embaixo/), 'Falta conferir': expect.stringMatching(/lado em que esta porta abre/) });
  });
  it('a Sequenziato não ganha pivô', () => expect(shapeOf('SEQUENZIATO 2425X30X817.5MM', [2425, 817.5, 30]).pivot).toBeNull());
});

describe('mão-amiga', () => {
  it.each([18, 25])('corte de 45° em um lado longo, em %i mm', thickness => {
    const dims = [100, 1350, thickness], name = `MAO AMIGA 100X1350X${thickness}X1350MM QUALQUER COR`, { geometry, issues } = build(name, dims, 'CORTAR-MARANELLO');
    expect(issues).toEqual([]);
    expect(100 * 1350 * thickness - volume(geometry)).toBeCloseTo(thickness ** 2 / 2 * 1350, -1);
    // Sai cru da máquina: nada de fita no corte.
    expect(geometry.groups.some(group => group.materialIndex === HANDLE_MATERIAL)).toBe(false);
    expect(Object.fromEntries(identityFacts(describePiece(piece(name, dims, 'CORTAR-MARANELLO'), dims, []), shapeOf(name, dims))).Trava).toMatch(/45° na espessura toda, em um lado de 1350 mm/);
    expect(shapeOf(name, dims).pending).toEqual([]);
  });
});

describe('Paileo e Paileo Edit', () => {
  it.each([['PAILEO USINADO-RIPADO 2640X450X15MM ITAPUA', [2640, 450, 15], 'CORTAR-BORDEAR-RASGO PAILEO'], ['PAINEL PAILEO EDIT 450X740X15 740X450X15X450MM ITAPUA', [740, 450, 15], 'CORTAR-BORDEAR-USINAGEM-PAILEO EDIT']])('%s', (name, dims, route) => {
    const { geometry, issues } = build(name, dims, route), shape = shapeOf(name, dims, route);
    expect(issues).toEqual([]);
    // 10 canais de 25 × 5 mm no comprimento todo, um a cada 45 mm: 450 mm fecham certo.
    expect(dims[0] * 450 * 15 - volume(geometry)).toBeCloseTo(10 * 25 * 5 * dims[0], -1);
    expect(shape.layers[1]).toMatchObject({ thickness: 30, z0: 10, strip: 25, always: true }); expect(shape.layers[1].strips).toHaveLength(10);
    expect([shape.layers[1].strips[0], shape.layers[1].strips[9]]).toEqual([22.5, 427.5]);
    const bars = slabGeometryFor(shape.layers[1], dims); bars.computeBoundingBox();
    expect(bars.boundingBox.max.y - bars.boundingBox.min.y).toBeCloseTo(430, 3); expect(volume(bars)).toBeCloseTo(10 * 25 * 30 * dims[0], -2);
    // Canal de 5 mm e régua em pé confirmados pela produção; no Edit só mudam a largura e o comprimento.
    expect(shape.facts.find(([name]) => name === 'Canais')[1]).toMatch(/10 canais de 25 × 5 mm/);
    expect(shape.pending).toEqual([]);
  });

  it('o canal lido do desenho vale mais que o desenhado pela regra', () => {
    const dims = [740, 450, 15], name = 'PAINEL PAILEO EDIT 450X740X15 740X450X15X450MM ITAPUA';
    const known = { face: true, path: true, width: true, depth: true, through: true, end_style: true };
    const own = { id: 'r1', type: 'slot', face: 'A', path: [[50, 225], [690, 225]], width: 25, depth: 7, through: false, end_style: 'square', state: 'validated', source: 'desenho', confirmed: known };
    const document = { schema_version: 1, state: 'validated', validation: { validated: true }, frame: { confirmed: true, source: 'desenho' }, operations: [own] };
    const drawn = buildPieceTechnicalGeometry(piece(name, dims, ''), document), ruled = buildPieceTechnicalGeometry(piece(name, dims, ''), undefined);
    // O canal do desenho ocupa o lugar dos dois vizinhos; os outros oito continuam.
    expect(drawn.appliedOperationIds).toEqual(['r1']); expect(drawn.geometry.userData.shapeIds).toHaveLength(8);
    expect(740 * 450 * 15 - volume(drawn.geometry)).toBeCloseTo(640 * 25 * 7 + 8 * 25 * 5 * 740, -1);
    // Um rasgo estreito no vão entre dois canais é outra usinagem: os dez continuam.
    const beside = buildPieceTechnicalGeometry(piece(name, dims, ''), { ...document, operations: [{ ...own, width: 12 }] });
    expect(beside.appliedOperationIds).toEqual(['r1']); expect(beside.geometry.userData.shapeIds).toHaveLength(10);
    expect(ruled.geometry.userData.shapeIds).toHaveLength(10);
  });

  it('um recorte de outra coisa não apaga os canais', () => {
    const { geometry, issues, appliedOperationIds } = buildPieceTechnicalGeometry(piece('PAINEL PAILEO EDIT 450X740X15 740X450X15X450MM ITAPUA', [740, 450, 15], ''), cutout([[300, 50], [360, 50], [360, 110], [300, 110]]));
    expect(issues).toEqual([]); expect(appliedOperationIds).toEqual(['p1']); expect(geometry.userData.shapeIds).toHaveLength(10);
  });

  it('a régua é uma peça própria, não um painel', () => {
    const described = describePiece(piece('REGUA PAILEO-RIPADO 2640X30X25MM ITAPUA', [2640, 30, 25], 'CORTAR-BORDEAR'), [2640, 30, 25], []);
    expect(described.identity.product).toBe('regua-paileo'); expect(pieceShape(described, [2640, 30, 25]).facts[0][1]).toMatch(/10 réguas/);
  });
});

describe('curva com fita', () => {
  const R = 150, dims = [900, 400, 25];
  const arc = Array.from({ length: 13 }, (_, i) => [900 - R + R * Math.sin(i / 12 * Math.PI / 2), 400 - R + R * Math.cos(i / 12 * Math.PI / 2)]).reverse();
  const drawing = { calibration: { status: 'candidate' }, dimensions_mm: dims, uncertainty_mm: 1, profile: { id: 'contorno', path: [[0, 0], [900, 0], ...arc, [0, 400]] } };
  it('o topo curvo vira fita, sem emenda desenhada entre as facetas', () => {
    const { geometry } = build('PAINEL CURVO 900X400X25', dims, 'CORTAR-BORDEAR-USI ESPECIAL', { drawing_reconstruction: drawing });
    const band = geometry.groups.find(group => group.materialIndex === CURVE_MATERIAL), p = geometry.attributes.position, normal = geometry.attributes.normal;
    let area = 0;
    for (let i = band.start; i < band.start + band.count; i += 3) { const [a, b, c] = [0, 1, 2].map(k => new Vector3().fromBufferAttribute(p, i + k)); area += b.sub(a).cross(c.sub(a)).length() / 2; }
    expect(area / (Math.PI / 2 * R * 25)).toBeCloseTo(1, 2);
    // Luz lisa: a normal de cada vértice aponta para fora do centro da curva.
    for (let i = band.start; i < band.start + band.count; i++) { const x = p.getX(i) + 450 - (900 - R), y = p.getY(i) + 200 - (400 - R); expect((normal.getX(i) * x + normal.getY(i) * y) / Math.hypot(x, y)).toBeGreaterThan(.998); }
    const lines = pieceOutline(geometry).attributes.position, upright = new Set();
    for (let i = 0; i < lines.count; i += 2) if (Math.abs(lines.getZ(i) - lines.getZ(i + 1)) > 1) upright.add(`${Math.round(lines.getX(i))},${Math.round(lines.getY(i))}`);
    expect(upright.size).toBeLessThanOrEqual(5);
  });

  it.each([['CN- TAMPO ARR 1L DIREITA 1417X515X15', 'CORTAR-BORDEAR', true], ['CN- CURVO BASE ARREDONDADA 1 LADO V2', 'CORTAR-BORDEAR-FURAR', true], ['PAINEL CURVO 2 LADOS', 'CORTAR-BORDEAR-USI ESPECIAL', true], ['CN- CURVO TRAVESSA VERTICAL 03', 'CORTAR-BORDEAR-FURAR', false], ['LATERAL ESQ', 'CORTAR-BORDEAR', false], ['TAMPO CURVO', 'CORTAR', false]])('%s avisa da marcenaria: %#', (name, route, expected) => {
    const facts = shapeOf(name, [900, 400, 18], route)?.facts || [];
    expect(facts.some(([key, value]) => key === 'Curva' && /marcenaria/.test(value))).toBe(expected);
  });

  it('polígono de cantos vivos não é curva', () => {
    expect(curvedEdges([[0, 0], [900, 0], [900, 300], [800, 400], [0, 400]])).toEqual([]);
    expect(hasCurvedProfile({ segments: [{ type: 'line' }, { type: 'arc', radius: 4 }] })).toBe(false); expect(hasCurvedProfile({ segments: [{ type: 'arc', radius: 60 }] })).toBe(true);
  });
});

describe('Gallardo Leger e as peças que viram um produto só', () => {
  const name = e => `PAINEL GALLARDO LEGER ${e}MM 816X406X${e}X406MM NOGUEIRA THAR`;
  it('a peça de 6 mm é moldura vazada e a de trás é lisa', () => {
    const front = shapeOf(name(6), [816, 406, 6]), back = shapeOf(name(15), [816, 406, 15]);
    expect(describePiece(piece(name(6), [816, 406, 6]), [816, 406, 6]).identity.product).toBe('gallardo-leger');
    expect(front.windows).toMatchObject([{ frame: 70 }]);
    expect(back?.windows || []).toEqual([]);
  });
  it('o quadro do desenho do PCP vale mais que a medida padrão', () => {
    const dims = [816, 406, 6], source = { ...piece(name(6), dims), drawing_reconstruction: { calibration: { status: 'candidate' }, dimensions_mm: dims, uncertainty_mm: 1, inner_frame: { width_mm: 64, margins_mm: [64, 64, 64, 64], uncertainty_mm: 1, rect: [64, 64, 752, 342] } } };
    const shape = pieceShape(describePiece(source, dims, []), dims);
    expect(shape.windows).toMatchObject([{ frame: 64 }]);
    expect(shape.facts.some(([, value]) => /desenho do PCP/.test(value))).toBe(true);
  });
  it('a janela é aberta de verdade na chapa', () => {
    const [F, G, E] = [816, 406, 6], solid = volume(slabGeometryFor({ thickness: E }, [F, G, E])), open = volume(slabGeometryFor({ thickness: E, frame: 70 }, [F, G, E]));
    expect(Math.abs(solid)).toBeCloseTo(F * G * E, -1);
    // Os cantos da janela têm o raio de 1 mm da fresa: sobram (4 − π) × 6 ≈ 5 mm³.
    expect(Math.abs(solid) - Math.abs(open)).toBeCloseTo((F - 140) * (G - 140) * E - (4 - Math.PI) * E, 0);
  });
});
