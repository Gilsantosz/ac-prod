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

  it('marcas que nenhum modelo explica continuam pendentes', () => {
    const result = readPieceWithLibrary(piece('LATERAL ESQ', [720, 540, 15], [dot(100, 100), dot(400, 300)]));
    expect(result.operations).toEqual([]);
    expect(result.pending).toBe(2);
  });

  it('"sem furação" não cria furos e avisa', () => {
    const result = readPieceWithLibrary(piece('PAINEL PEGBOARD S/ FURACAO', [600, 300, 15], [dot(100, 100)]));
    expect(result.operations).toEqual([]);
    expect(result.notes.join(' ')).toMatch(/não tem furação/);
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
