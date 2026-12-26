import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { decodeMonoBmp } from './pcpDiagram.mjs';
import { reconstructDrawing } from './pieceDrawingHoles.mjs';
import { drawingAlignmentArrow } from './pieceDrawingSymbols.mjs';
import { describePiece, hingeCountFor, identifyPiece, identityFacts, identityReferences, routeProcesses } from './pieceIdentity.mjs';
import { readPieceWithLibrary, withWoodworkingLibrary } from './woodworkingLibrary.mjs';

const fixture = name => { const bytes = readFileSync(`tests/fixtures/piece-reconstruction/${name}.bmp`); return decodeMonoBmp(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length)); };

/** Porta como o Promob desenha: caneta de 11 px, largura útil de 740 px, F na horizontal. */
const PEN = 11;
function promobDoor([length, width], { cups = [], holes = [] } = {}) {
  const k = 740 / length, left = 40, top = 120, w = 800, h = Math.ceil(top + width * k + 120), mask = new Uint8Array(w * h);
  const px = ([x, y]) => [left + x * k, top + (width - y) * k];
  const paint = test => { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (test(x, y)) mask[y * w + x] = 1; };
  const x1 = left + length * k, y1 = top + width * k, half = PEN / 2;
  paint((x, y) => x >= left - half && x <= x1 + half && y >= top - half && y <= y1 + half && !(x > left + half && x < x1 - half && y > top + half && y < y1 - half));
  for (const [points, diameter] of [[cups, 35], [holes, 5]]) for (const point of points) {
    const [cx, cy] = px(point), r = diameter * k / 2;
    paint((x, y) => { const d = Math.hypot(x - cx, y - cy); return d <= r + half && d >= r - half; });
  }
  return { width: w, height: h, mask };
}

describe('o que a peça é, pela descrição e pela rota do PCP', () => {
  const cases = [
    ['PAINEL PTA INF DIR 2D CINZA SAGRADO', 'CORTAR-BORDEAR-FURAR', 'porta-giro'], ['BASC INF DIR 2DOB MARANELLO LONGO OFF WHITE', 'CORTAR-BORDEAR-FURAR-MARANELLO', 'basculante'],
    ['PAINEL GAVETA FR DE GAV OFF WHITE', 'CORTAR-BORDEAR', 'frente-gaveta'], ['CONTRA FRENTE GAVETA', '', 'contra-frente'], ['CONTRA FRENTE PORTA TEMPERO', '', 'contra-frente'],
    ['LATERAL DIREITA GAVETA', '', 'lateral-gaveta'], ['LATERAL DIREITA', '', 'lateral'], ['FUNDO GAVETA OCULTA', '', 'fundo-gaveta'], ['PIVOTANTE 2077X30X874MM', 'BORDEAR', 'porta-pivotante'],
    ['CHAPA PIVOTANTE 6MM 2077X874X6X874MM PADRAO', 'CORTAR-PORTA PIVOTANTE', 'chapa-pivotante'], ['PAINEL PTA DES RO65 DIR CARVALHO DIAN', '', 'porta-correr'], ['PTA CORR DOMINUS DIR SORRENTO F458 AURORA TRAMA', '', 'porta-correr'],
    ['TRAVESSA MARANELLO BORDO 1 LONGO', '', 'travessa-puxador'], ['MAO AMIGA 100X1350X18X1350MM QUALQUER COR', 'CORTAR-MARANELLO', 'mao-amiga'], ['PAINEL PORTA JOIAS 1000X450X18X450MM', '', 'painel-porta-joias'],
    ['PRATELEIRA FIXA COM LED 18MM', '', 'prateleira'], ['PORTA TREVISO PALHA NATURAL 496X996X18X996MM', 'CORTAR-BORDEAR-USINAGEM', 'porta-treviso'], ['PAINEL GALLARDO ZERO VIDRO 15MM', '', 'gallardo-zero-vidro'],
    ['PAINEL GALLARDO TRAVESSA 2', '', 'gallardo-travessa'], ['TAMPO SUP ENGROSSURADO', 'BORDEAR', 'tampo-engrossurado'], ['PORTA VENTILADA', '', 'porta-ventilada'], ['CN- MASCARA ELETRO FAIXA INF', '', 'mascara-eletro'], ['PESEIRA', '', 'peseira'], ['LINHA PIETTRA', 'CORTAR', 'chapa-piettra'], ['CHAPA TAMBURATO 6MM', '', 'chapa-tamburato'],
  ];
  it.each(cases)('%s', (name, route, product) => { expect(identifyPiece({ name, route }).product).toBe(product); });

  it('"PORTA CEGA" é porta fixa, não furo cego', () => {
    expect(identifyPiece({ name: 'PORTA CEGA 2270X610X18X610MM BRANCO TX', route: 'CORTAR-BORDEAR-FURAR', dimensions: [2270, 610, 18] })).toMatchObject({ label: 'Porta cega (fixa)', hinges: null });
  });

  it('dobradiças: quantidade pela altura da porta e pela largura da basculante', () => {
    expect([272, 900, 902, 1574, 1616, 1996, 2006, 2696].map(hingeCountFor)).toEqual([2, 2, 3, 3, 4, 4, 5, 5]);
    expect(identifyPiece({ name: 'PTA DORM ESQ 5D BRANCO TX', route: 'CORTAR-BORDEAR-FURAR', dimensions: [2416, 496, 18] }).hinges).toMatchObject({ count: 5, expected: 5, along: 'F', drilled: true, hardware: true, conflict: null });
    expect(identifyPiece({ name: 'BASC INF DIR 2D MARANELLO LONGO AURORA TRAMA', route: 'CORTAR-BORDEAR-FURAR-MARANELLO', dimensions: [292, 886, 18] }).hinges).toMatchObject({ count: 2, expected: 2, along: 'G' });
    expect(identifyPiece({ name: 'PTA ESQ 2D BRANCO', route: 'CORTAR-BORDEAR-FURAR', dimensions: [2400, 500, 18] }).hinges.conflict).toMatch(/pede 2 .* são 5/);
  });

  it('"S/ DOB C/ FURA" tem a furação sem a ferragem; "S/ DOB S/ FURA" não tem nenhuma', () => {
    expect(identifyPiece({ name: 'DORM S/ DOB C/ FURA DIR 5D OFF WHITE', route: 'CORTAR-BORDEAR-FURAR', dimensions: [2466, 396.5, 18] }).hinges).toMatchObject({ count: 5, drilled: true, hardware: false });
    expect(identifyPiece({ name: 'DORM S/ DOB S/ FURA ESQ 5D SORRENTO F458 LINEAR NOGUEIRA ASTI', route: 'CORTAR-BORDEAR-SORRENTO', dimensions: [2106, 820, 18] }).hinges).toMatchObject({ drilled: false, hardware: false });
  });

  it('"2D" em frente de gaveta não vira dobradiça', () => {
    const front = identifyPiece({ name: 'FR DE GAV DIR 2D MARANELLO LONGO OFF WHITE', route: 'CORTAR-BORDEAR-MARANELLO', dimensions: [370, 646, 18] });
    expect(front.hinges).toBeNull();
    expect(front.notes.join(' ')).toMatch(/não é dobradiça/);
  });

  it('puxador: TOPO na borda curta, LONGO na comprida; cava com cor própria', () => {
    const handle = (name, dimensions, extra) => identifyPiece({ name, dimensions, route: 'CORTAR-BORDEAR-FURAR-MARANELLO', ...extra }).handle;
    expect(handle('PTA INF DIR 2D MARANELLO TOPO CARVALHO HANOVER', [742, 446.5, 18])).toMatchObject({ axis: 'G', edge: 'de cima' });
    expect(handle('PTA SUP ESQ 3D MARANELLO TOPO OFF WHITE', [1125, 371.5, 18])).toMatchObject({ axis: 'G', edge: 'de baixo' });
    expect(handle('FR DE GAV DIR 2D MARANELLO LONGO OFF WHITE', [370, 646, 18])).toMatchObject({ axis: 'G', edge: 'de cima' });
    expect(handle('BASC INF DIR 2D MARANELLO LONGO AURORA TRAMA', [292, 886, 18])).toMatchObject({ axis: 'G', edge: 'de baixo' });
    expect(handle('PTA ESQ 5D SORRENTO 1100 GIANDUIA PURO', [2636, 473, 18], { cavaColor: 'COR CAVA FREIJO PURO' })).toMatchObject({ kind: 'cava', axis: 'F', length: 1100, color: 'FREIJO PURO', section: 'cava' });
    expect(handle('PAINEL PTA S/ PUX ESQ 5D BRANCO', [2416, 496, 18])).toMatchObject({ none: true });
  });

  it('chapa da pivotante: a medida acabada vem do nome, F e G trazem a sobra de corte', () => {
    const sheet = identifyPiece({ name: 'CHAPA PIVOTANTE 6MM 2077X874X6X874MM PADRAO', route: 'CORTAR-PORTA PIVOTANTE', dimensions: [2097, 894, 6] });
    expect(sheet.finished).toEqual({ dimensions: [2077, 874], trim: [10, 10] });
    expect(sheet.pending).toContain('posição do pivô');
  });

  it('separa as etapas da rota sem contar "USINAGEM" duas vezes', () => {
    expect(routeProcesses('CORTAR-BORDEAR-CANAL-FURAR-USINAGEM').map(step => step.key)).toEqual(['CANAL', 'FURAR', 'USINAGEM']);
    expect(routeProcesses('CORTAR-BORDEAR').map(step => step.key)).toEqual([]);
  });
});

describe('símbolos do desenho', () => {
  it('lê a borda da face de alinhamento nos desenhos reais', () => {
    expect(reconstructDrawing(fixture('10139376'), null, [350, 152, 15]).alignment).toMatchObject({ face: 'Y+', side: 'top' });
    expect(reconstructDrawing(fixture('10223109'), null, [400, 420, 15]).alignment).toMatchObject({ face: 'Y+', side: 'right' });
    expect(reconstructDrawing(fixture('10138495'), null, [2180, 620, 6]).alignment).toBeNull();
  });

  it('não confunde B1, cotas e moldura com a seta', () => {
    const image = promobDoor([700, 400]);
    expect(drawingAlignmentArrow(image, { x: 40, y: 120, width: 740, height: 400 * 740 / 700 }, PEN)).toBeNull();
  });

  it('separa Ø5 de Ø8 na lateral de gaveta real', () => {
    const drawing = reconstructDrawing(fixture('10139376'), null, [350, 152, 15]);
    expect(drawing.holes.every(hole => hole.diameter === null)).toBe(true);
    const { operations } = readPieceWithLibrary({ piece_name: 'LATERAL GAVETA', drawing_reconstruction: drawing }, [350, 152, 15]);
    const holes = operations.filter(op => op.type === 'hole').sort((a, b) => a.x - b.x || a.y - b.y).map(op => op.diameter);
    expect(holes.filter(d => d === 5)).toHaveLength(4);
    expect(holes.filter(d => d === 8)).toHaveLength(2);
  });
});

describe('porta alta desenhada em escala pequena', () => {
  const dims = [2416, 496, 18], along = [100, 654, 1208, 1762, 2316];
  const door = (extra = {}) => {
    const piece = { id: 'p', pcp_import_batch_id: 'b', piece_name: 'PAINEL PTA DORM ESQ 5D BRANCO TX', width: dims[0], height: dims[1], thickness: dims[2],
      cut_plan: { description: 'PAINEL PTA DORM ESQ 5D BRANCO TX', route: 'CORTAR-BORDEAR-FURAR', cava_color: null, programs: { a: 'PAI1A', b: null } }, ...extra };
    return { ...piece, drawing_reconstruction: reconstructDrawing(promobDoor(dims, { cups: along.map(x => [x, 21.5]) }), null, dims) };
  };

  it('o ponto cheio do caneco vira Ø35 e a quantidade confere com a descrição', () => {
    const reading = readPieceWithLibrary(door(), dims);
    expect(reading.models.map(model => [model.id, model.count])).toEqual([['dobradica', 5]]);
    expect(reading.operations.every(op => op.diameter === 35 && op.through === false)).toBe(true);
    expect(reading.placement).toMatchObject({ hingeFace: { face: 'Y-', proof: 'desenho' }, cups: { found: 5, expected: 5, match: true } });
  });

  it('furo pequeno na mesma escala não vira caneco nem ganha diâmetro inventado', () => {
    const piece = { ...door(), drawing_reconstruction: reconstructDrawing(promobDoor(dims, { holes: [[100, 60], [2316, 60]] }), null, dims) };
    const { operations } = readPieceWithLibrary(piece, dims);
    expect(operations.every(op => op.diameter === 8)).toBe(true);
    expect(operations[0].source.defaults.join(' ')).toMatch(/símbolo/);
  });

  it('porta muito estreita: caneta grossa em relação à peça não esconde os canecos', () => {
    const narrow = [2696, 250, 18], piece = { ...door(), width: narrow[0], height: narrow[1], drawing_reconstruction: reconstructDrawing(promobDoor(narrow, { cups: [90, 720, 1348, 1976, 2606].map(x => [x, 21.5]) }), null, narrow) };
    expect(readPieceWithLibrary(piece, narrow)).toMatchObject({ models: [{ id: 'dobradica', count: 5 }], placement: { hingeFace: { face: 'Y-' }, cups: { match: true } } });
  });

  it('o mesmo caneco visto como círculo e como marca da borda conta uma vez', () => {
    const size = [1840, 371.5, 18], description = 'PAINEL PTA PEGBOARD S/ DOBR C/ FUR DIR 4D JEQUITIBA ROSA';
    const piece = { ...door(), piece_name: description, width: size[0], height: size[1], cut_plan: { description, route: 'CORTAR-BORDEAR-FURAR-USINAGEM' },
      drawing_reconstruction: reconstructDrawing(promobDoor(size, { cups: [90, 643, 1197, 1750].map(x => [x, 21.5]) }), null, size) };
    const reading = readPieceWithLibrary(piece, size);
    expect(reading.operations.map(op => op.diameter)).toEqual([35, 35, 35, 35]);
    expect(reading.identity.hinges).toMatchObject({ drilled: true, hardware: false });
  });

  it('avisa quando faltam canecos no desenho', () => {
    const piece = { ...door(), drawing_reconstruction: reconstructDrawing(promobDoor(dims, { cups: along.slice(0, 4).map(x => [x, 21.5]) }), null, dims) };
    expect(readPieceWithLibrary(piece, dims).notes.join(' ')).toMatch(/pede 5 dobradiça.* mostra 4/);
  });

  it('a ficha e as referências do 3D saem da mesma leitura', () => {
    const piece = door({ piece_name: 'PTA ESQ 5D MARANELLO LONGO BRANCO' });
    piece.cut_plan = { ...piece.cut_plan, description: 'PTA ESQ 5D MARANELLO LONGO BRANCO', route: 'CORTAR-BORDEAR-FURAR-MARANELLO' };
    const described = describePiece(piece, dims, withWoodworkingLibrary(piece, undefined).operations);
    expect(described.placement).toMatchObject({ hingeFace: { face: 'Y-' }, handleFace: { face: 'Y+', proof: 'dobradiças do desenho' } });
    const facts = Object.fromEntries(identityFacts(described));
    expect(facts.Tipo).toMatch(/Porta de giro · mão esquerda/);
    expect(facts.Puxador).toMatch(/lateral esquerda da face A/);
    expect(facts['Falta conferir']).toBeUndefined();
    const references = identityReferences(described, dims, { grain: { axis: 'F' } });
    expect(references.map(item => item.key)).toEqual(['handle', 'hinge', 'grain']);
    // A faixa fica dentro da peça, na borda certa.
    expect(references[0].corners.every(([x, y]) => Math.abs(x) <= dims[0] / 2 && y <= dims[1] / 2 && y >= dims[1] / 2 - 30.001)).toBe(true);
  });
});
