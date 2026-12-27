import { describe, expect, it } from 'vitest';
import { normalizeTechnicalDocument, RENDER_OPERATION_LIMIT, TECHNICAL_OPERATION_LIMIT } from './pieceTechnicalModel.mjs';
import { isLibraryOperation, normalizeDescription, readDescription, readPieceWithLibrary, regularAxis, withWoodworkingLibrary } from './woodworkingLibrary.mjs';

// Marcas do desenho como a reconstrução entrega: centro em mm, sem diâmetro, profundidade nem face.
let serial = 0;
const dot = (x, y) => ({ id: `desenho-furo-${++serial}`, type: 'hole', face: null, display_face: 'A', x, y, diameter: null, depth: null, through: null, state: 'pending', source: { kind: 'raster_center' } });
const ring = (x, y, pixels) => ({ ...dot(x, y), source: { kind: 'raster_circle', pixel_region: { x: 0, y: 0, width: pixels, height: pixels } } });
const edge = (side, along, thickness) => ({ id: `desenho-topo-${++serial}`, type: 'hole', face: side, display_face: side, x: along, y: thickness / 2, edge_mark: { side }, state: 'pending', source: { kind: 'raster_edge_mark' } });
const piece = (name, [length, width, thickness], annotations, scale = [2, 2]) => ({ id: name, piece_name: name, length, width, thickness,
  drawing_reconstruction: { calibration: { status: 'candidate', mm_per_pixel: scale }, annotations } });
// Erro de leitura do desenho (±2 mm), sempre igual para o teste ser reproduzível.
const jitter = i => [1.7, -1.2, 0.4, -1.9, 1.1, -0.6, 2][i % 7];

describe('dicionário da marcenaria', () => {
  it('entende as abreviações do PCP e as negações', () => {
    expect(normalizeDescription('PAINEL PTA PEGBOARD S/ DOBR C/ FUR ESPECIAL DIR 4D JEQUITIBÁ ROSA 359.'))
      .toBe('PAINEL PTA PEGBOARD SEM DOBR COM FUR ESPECIAL DIR 4D JEQUITIBA ROSA 359');
    const reading = readDescription('PAINEL PTA PEGBOARD S/ DOBR C/ FUR ESPECIAL DIR 4D JEQUITIBA ROSA 359.');
    expect([...reading.terms]).toEqual(expect.arrayContaining(['PORTA', 'PEGBOARD', 'FURO', 'ESPECIAL']));
    expect([...reading.negated]).toEqual(['DOBRADICA']);
    // "359." é a largura e "4D" não é diâmetro.
    expect(reading.diameter).toBeNull();
    expect(reading.through).toBeNull();
  });

  it('"sem furo de dobradiça" nega só a dobradiça; "sem furação" nega tudo', () => {
    const hinge = readDescription('PORTA SEM FURO DE DOBRADIÇA');
    expect([...hinge.negated]).toEqual(['DOBRADICA']);
    expect(hinge.terms.has('PORTA')).toBe(true);
    expect([...readDescription('LATERAL S/ FURAÇÃO').negated]).toEqual(['FURACAO']);
  });

  it('lê diâmetro, profundidade e passante/cego escritos na descrição', () => {
    expect(readDescription('PAINEL PEG BOARD Ø10').diameter).toBe(10);
    expect(readDescription('TAMPO C/ FURO 6,5MM PASSANTE')).toMatchObject({ diameter: 6.5, through: true });
    expect(readDescription('BASE FUROS CEGOS PROF. 10')).toMatchObject({ depth: 10, through: false });
    expect(readDescription('PAINEL PASSA-FIO').terms.has('PASSAFIO')).toBe(true);
  });
});

describe('grade regular', () => {
  it('ajusta o passo de projeto e centraliza a grade quase centralizada', () => {
    const measured = Array.from({ length: 21 }, (_, i) => 61.5 + i * 80 + jitter(i));
    const axis = regularAxis(measured, 1723);
    expect(axis).toMatchObject({ step: 80, centered: true, count: 21 });
    expect(axis.values[0]).toBe(61.5);
    expect(axis.values[20]).toBe(1661.5);
  });

  it('mantém as posições lidas quando não há passo regular', () => {
    const axis = regularAxis([40, 95, 300], 800);
    expect(axis.step).toBeNull();
    expect(axis.values).toEqual([40, 95, 300]);
  });
});

describe('modelos da biblioteca', () => {
  it('pegboard: todas as marcas viram furos passantes Ø8 em grade de 80 mm', () => {
    const marks = [];
    for (let row = 0; row < 4; row++) for (let col = 0; col < 21; col++) marks.push(dot(61.5 + col * 80 + jitter(col + row), 59.65 + row * 80 + jitter(row * 3 + col)));
    const result = readPieceWithLibrary(piece('PAINEL PTA PEGBOARD S/ DOBR C/ FUR ESPECIAL DIR 4D JEQUITIBA ROSA 359.', [1723, 359.3, 18], marks));
    expect(result.operations).toHaveLength(84);
    expect(result.operations.every(op => op.through && op.diameter === 8 && op.depth === 18 && op.face === 'A')).toBe(true);
    expect(new Set(result.operations.map(op => op.x)).size).toBe(21);
    expect([...new Set(result.operations.map(op => op.y))].sort((a, b) => a - b)).toEqual([59.7, 139.7, 219.7, 299.7]);
    expect(result.models[0]).toMatchObject({ id: 'pegboard', count: 84, defaults: ['Ø8'], grid: { x: 80, y: 80, centered: true } });
    expect(result.notes.join(' ')).toMatch(/Pegboard: 84 furos passantes Ø8 mm em grade de 80 × 80 mm centralizada/);
    expect(result.notes.join(' ')).toMatch(/Sem dobradiça/);
    expect(result.pending).toBe(0);
  });

  it('pegboard com diâmetro na descrição não usa o padrão', () => {
    const result = readPieceWithLibrary(piece('PAINEL PEGBOARD FURO Ø6', [600, 300, 15], [dot(100, 100), dot(200, 100)]));
    expect(result.operations.map(op => op.diameter)).toEqual([6, 6]);
    expect(result.models[0].defaults).toEqual([]);
  });

  it('dobradiça: círculo de caneco perto da borda da porta vira Ø35 cego', () => {
    const marks = [ring(100, 22, 17), ring(600, 21, 18)];
    const result = readPieceWithLibrary(piece('PORTA C/ DOBR', [700, 400, 18], marks));
    expect(result.operations).toHaveLength(2);
    expect(result.operations[0]).toMatchObject({ diameter: 35, depth: 12, through: false, face: 'A' });
    expect(readPieceWithLibrary(piece('PORTA S/ DOBR', [700, 400, 18], [ring(100, 22, 17)])).operations).toEqual([]);
  });

  it('puxador: par de marcas a 128 mm vira dois furos passantes Ø5 exatamente a 128 mm', () => {
    const result = readPieceWithLibrary(piece('FRENTE GAVETA C/ PUX', [500, 180, 18], [dot(184, 91), dot(314, 89)]));
    expect(result.operations).toHaveLength(2);
    const [left, right] = [...result.operations].sort((a, b) => a.x - b.x);
    expect(right.x - left.x).toBe(128);
    expect(left.y).toBe(right.y);
    expect(left).toMatchObject({ diameter: 5, through: true });
  });

  it('sistema 32: fila de furos a cada 32 mm vira furos cegos Ø5', () => {
    const marks = Array.from({ length: 6 }, (_, i) => dot(37 + jitter(i) / 2, 200 + i * 32 + jitter(i)));
    const result = readPieceWithLibrary(piece('LATERAL DIR', [720, 540, 15], marks));
    expect(result.models[0].id).toBe('sistema32');
    expect(result.operations.every(op => op.diameter === 5 && op.through === false && op.depth === 12)).toBe(true);
    const ys = result.operations.map(op => op.y).sort((a, b) => a - b);
    expect(ys.slice(1).map((y, i) => tenth(y - ys[i]))).toEqual([32, 32, 32, 32, 32]);
  });

  it('cavilha e minifix: furos de topo com diâmetro e profundidade do padrão', () => {
    const result = readPieceWithLibrary(piece('BASE C/ CAVILHA', [800, 500, 18], [edge('X-', 60, 18), edge('X-', 440, 18)]));
    expect(result.operations.map(op => [op.face, op.diameter, op.depth, op.through])).toEqual([['X-', 8, 20, false], ['X-', 8, 20, false]]);
  });

  it('furo passante pedido na descrição, sem modelo específico', () => {
    const result = readPieceWithLibrary(piece('TAMPO FURO PASSANTE', [900, 500, 25], [dot(450, 250)]));
    expect(result.operations[0]).toMatchObject({ diameter: 5, through: true, depth: 25 });
    expect(result.operations[0].source.defaults).toEqual(['Ø5']);
  });

  it('sem modelo na descrição, o ponto do desenho vira furo Ø8 cego de 12 mm (padrão de referência)', () => {
    const result = readPieceWithLibrary(piece('LATERAL ESQ', [720, 540, 15], [dot(100, 100), dot(400, 300)]));
    expect(result.operations.map(op => [op.type, op.face, op.x, op.y, op.diameter, op.depth, op.through])).toEqual([['hole', 'A', 100, 100, 8, 12, false], ['hole', 'A', 400, 300, 8, 12, false]]);
    expect(result.models).toMatchObject([{ id: 'desenho', count: 2 }]);
    expect(result.operations[0].source.defaults).toEqual(['Ø8 (o ponto do desenho é símbolo)', 'profundidade 12']);
    expect(result.notes.join(' ')).toMatch(/Furação do desenho: 2 furos na face na posição e no tamanho do desenho \(Ø8 mm\)\. Padrão de referência .*: confira\./);
    expect(result.pending).toBe(0);
  });

  it('"sem furação" não cria furos e avisa', () => {
    const result = readPieceWithLibrary(piece('PAINEL PEGBOARD S/ FURACAO', [600, 300, 15], [dot(100, 100)]));
    expect(result.operations).toEqual([]);
    expect(result.notes.join(' ')).toMatch(/não tem furação/);
  });
});

describe('furação do desenho: a peça segue o desenho quando a descrição não nomeia modelo', () => {
  const groove = (path, region) => ({ id: `desenho-traco-${++serial}`, type: 'slot', face: null, display_face: 'A', x: (path[0][0] + path[1][0]) / 2, y: (path[0][1] + path[1][1]) / 2, path,
    width: null, depth: null, through: null, end_style: null, state: 'pending', source: { kind: 'raster_parallel_lines', pixel_region: region } });
  const outline = path => ({ id: `desenho-perfil-${++serial}`, type: 'pocket', face: null, display_face: 'A', x: 0, y: 0, path, state: 'pending', source: { kind: 'raster_internal_profile' } });
  const drawn = (name, dims, annotations, stroke = 4) => { const p = piece(name, dims, annotations, [0.5, 0.5]); p.drawing_reconstruction.stroke_pixels = stroke; return p; };

  it('círculo em escala usa a broca do desenho; Ø35 perto da borda é cego, Ø60 é passante', () => {
    const result = readPieceWithLibrary(piece('LATERAL', [700, 400, 18], [ring(100, 22, 17.6), ring(350, 200, 30)]));
    expect(result.operations.map(op => [op.diameter, op.depth, op.through])).toEqual([[35, 12, false], [60, 18, true]]);
    expect(result.operations[0].source.defaults).toEqual(['Ø35 pelo círculo do desenho', 'profundidade 12']);
  });

  it('chapa fina (até 10 mm) recebe furo passante', () => {
    expect(readPieceWithLibrary(piece('FUNDO', [800, 500, 6], [dot(100, 100)])).operations[0]).toMatchObject({ diameter: 8, depth: 6, through: true });
  });

  it('furo de topo do desenho vira Ø8 × 20 mm na borda certa', () => {
    const result = readPieceWithLibrary(piece('LATERAL ESQUERDA', [400, 420, 15], [edge('X-', 37, 15), edge('X+', 383, 15)]));
    expect(result.operations.map(op => [op.face, op.x, op.y, op.diameter, op.depth, op.through])).toEqual([['X-', 37, 7.5, 8, 20, false], ['X+', 383, 7.5, 8, 20, false]]);
    expect(result.notes.join(' ')).toMatch(/2 furos de topo/);
  });

  it('linhas paralelas viram canal na largura desenhada, passando para fora da peça nas pontas', () => {
    // 350 × 152 a 0,5 mm/px: linhas de 4 px com eixos a 13 px (6,5 mm) uma da outra.
    const result = readPieceWithLibrary(drawn('LATERAL GAVETA', [350, 152, 15], [groove([[1.5, 13], [348.5, 13]], { x: 5, y: 100, width: 694, height: 17 })]));
    expect(result.operations).toHaveLength(1);
    expect(result.operations[0]).toMatchObject({ type: 'slot', path: [[-1, 13], [351, 13]], width: 6.5, depth: 8, through: false, end_style: 'square',
      confirmed: expect.objectContaining({ overrun: true }) });
    expect(result.notes.join(' ')).toMatch(/1 canal na posição e no tamanho do desenho/);
  });

  it('canal que para no meio da peça tem ponta redonda', () => {
    const result = readPieceWithLibrary(drawn('BASE', [600, 400, 18], [groove([[100, 50], [300, 50]], { x: 200, y: 90, width: 400, height: 16 })]));
    expect(result.operations[0]).toMatchObject({ type: 'slot', path: [[100, 50], [300, 50]], end_style: 'round', confirmed: expect.objectContaining({ overrun: false }) });
  });

  it('contorno fechado retangular vira recorte passante no eixo da linha; seta (contorno irregular) não', () => {
    const rectangle = outline([[200, 100], [300, 100], [300, 160], [200, 160]]);
    const arrow = outline([[400, 50], [480, 50], [480, 40], [500, 60], [480, 80], [480, 70], [400, 70]]);
    const result = readPieceWithLibrary(drawn('TAMPO', [600, 400, 18], [rectangle, arrow]));
    expect(result.operations).toHaveLength(1);
    // Meio traço (4 px × 0,5 mm / 2 = 1 mm) para fora: o branco termina na linha, o corte passa no eixo dela.
    expect(result.operations[0]).toMatchObject({ type: 'pocket', path: [[199, 99], [301, 99], [301, 161], [199, 161]], through: true, depth: 18 });
    expect(result.pending).toBe(1);
  });

  it('rebaixo encostado na borda (porta pivotante) fica dentro da face e o 3D aceita', () => {
    // Faixas de 105 mm ao longo das bordas de uma chapa de 6 mm: o meio traço passava 1 mm da face.
    const p = drawn('CHAPA PIVOTANTE 6MM', [2557, 940, 6], [outline([[0.5, 836.6], [2556.5, 836.6], [2556.5, 939.5], [0.5, 939.5]]), outline([[0.5, 0.5], [2556.5, 0.5], [2556.5, 105.3], [0.5, 105.3]])]);
    const result = readPieceWithLibrary(p);
    expect(result.operations.map(op => op.path)).toEqual([[[0, 835.6], [2557, 835.6], [2557, 940], [0, 940]], [[0, 0], [2557, 0], [2557, 106.3], [0, 106.3]]]);
    expect(normalizeTechnicalDocument(p, withWoodworkingLibrary(p, undefined)).pendingOperations).toEqual([]);
  });

  it('o 3D escava furos, topo, canal e recorte do desenho sem nenhuma usinagem recusada', async () => {
    const { buildPieceTechnicalGeometry } = await import('./pieceTechnicalGeometry.js');
    const p = drawn('LATERAL', [350, 152, 15], [dot(40, 76), dot(310, 76), edge('X-', 76, 15), groove([[1.5, 13], [348.5, 13]], { x: 5, y: 100, width: 694, height: 17 }),
      outline([[150, 60], [200, 60], [200, 100], [150, 100]])]);
    const doc = withWoodworkingLibrary(p, undefined), normalized = normalizeTechnicalDocument(p, doc);
    expect(normalized.pendingOperations).toEqual([]);
    expect(normalized.operations.map(op => op.type).sort()).toEqual(['hole', 'hole', 'hole', 'pocket', 'slot']);
    const built = buildPieceTechnicalGeometry(p, doc);
    expect(built.issues).toEqual([]);
    expect(built.appliedOperationIds).toHaveLength(5);
  });

  it('traço solto (sem par) continua pendente: pode ser cota, dobra ou indicação', () => {
    const line = { id: `desenho-traco-${++serial}`, type: 'linear_mark', face: null, display_face: 'A', x: 100, y: 50, path: [[50, 50], [150, 50]], state: 'pending', source: { kind: 'raster_line' } };
    expect(withWoodworkingLibrary(piece('BASE', [600, 400, 18], [line]), undefined)).toBeUndefined();
  });
});

describe('documento técnico da biblioteca para o 3D', () => {
  const pegboard = () => piece('PAINEL PEGBOARD', [600, 300, 15], [dot(100, 100), dot(200, 100), dot(300, 100)]);

  it('os furos da biblioteca passam pela mesma validação do 3D e são escavados', () => {
    const p = pegboard(), doc = withWoodworkingLibrary(p, undefined);
    const normalized = normalizeTechnicalDocument(p, doc);
    expect(normalized.operations).toHaveLength(3);
    expect(normalized.pendingOperations).toEqual([]);
    expect(normalized.operations.every(isLibraryOperation)).toBe(true);
    expect(doc.library.models[0].id).toBe('pegboard');
    // Mesmo objeto para a mesma peça: o 3D não refaz a malha a cada renderização.
    expect(withWoodworkingLibrary(p, undefined)).toBe(doc);
  });

  it('não substitui operações cadastradas nem referencial com medidas divergentes', () => {
    const p = pegboard();
    const registered = { operations: [{ id: 'programa-1', type: 'hole', face: 'A', x: 50, y: 50, state: 'pending' }] };
    expect(withWoodworkingLibrary(p, registered)).toBe(registered);
    const conflict = { frame: { dimension_conflict: true } };
    expect(withWoodworkingLibrary(p, conflict)).toBe(conflict);
  });

  it('peça sem marcas de furo continua sem documento', () => {
    expect(withWoodworkingLibrary(piece('LATERAL', [720, 540, 15], []), undefined)).toBeUndefined();
  });

  it('pegboard com centenas de furos aparece inteiro na tela; o limite de gravação continua 128', () => {
    const marks = [];
    for (let row = 0; row < 13; row++) for (let col = 0; col < 26; col++) marks.push(dot(100 + col * 80, 15.6 + row * 80));
    const p = piece('PAINEL ESPECIAL PEGBOARD 3 DIR 1086.7X2200X25MM', [2200, 1086.69, 25], marks), doc = withWoodworkingLibrary(p, undefined);
    expect(doc.library.models[0]).toMatchObject({ id: 'pegboard', count: 338 });
    const normalized = normalizeTechnicalDocument(p, doc);
    expect(normalized.operations).toHaveLength(338);
    expect(normalized.pendingOperations).toEqual([]);
    expect(normalized.warnings).toEqual([]);
    // Documento gravado (sem a biblioteca) segue o limite do banco e do editor.
    const saved = normalizeTechnicalDocument(p, { ...doc, library: undefined });
    expect(saved.operations.length + saved.pendingOperations.length).toBe(TECHNICAL_OPERATION_LIMIT);
    expect(saved.warnings.join(' ')).toMatch(/Limite de 128 operações/);
  });

  it('respeita o limite de operações da tela', () => {
    const marks = [];
    for (let row = 0; row < 32; row++) for (let col = 0; col < 33; col++) marks.push(dot(40 + col * 60, 40 + row * 60));
    const result = readPieceWithLibrary(piece('PAINEL PEGBOARD', [2060, 2000, 18], marks));
    expect(result.operations).toHaveLength(RENDER_OPERATION_LIMIT);
    expect(result.pending).toBe(33 * 32 - RENDER_OPERATION_LIMIT);
  });
});

function tenth(n) { return Math.round(n * 10) / 10; }
