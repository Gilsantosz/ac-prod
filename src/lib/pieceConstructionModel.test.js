import { describe, expect, it } from 'vitest';
import { buildPieceConstruction, constructionFamily } from './pieceConstructionModel.mjs';
import { classifyConsultationPiece, isCommonMaranelloCrosspiece } from './orderConsultationModel.mjs';
import { pcpRowIdentity } from './pcpImportIdentity.mjs';
import { groupReadyJoineryPieces } from './manualJoineryService';

const batch = 'batch-1';
function row(n, thickness, options = {}) {
  const c = Array(33).fill('');
  Object.assign(c, { 1: options.project || 'Cozinha', 4: String(options.quantity || 1), 5: '826', 6: '451.5',
    7: String(thickness), 10: 'MDF BRANCO 2750X1850X6MM', 11: `PAINEL GALLARDO ZERO ${thickness}MM`,
    13: `GALZ0${thickness === 6 ? 1 : 2}.000${n}`, 15: options.program || '', 28: '147459', 31: options.group || '4667', ...options.cells });
  return { batch_id: options.batch || batch, row_number: n, barcode_normalized: `MARCENARIA-${n}`, raw_cells: c };
}
const component = { id: 'p1', pcp_import_batch_id: batch, piece_name: 'PAINEL GALLARDO ZERO 6MM', order_number: '147459', width: 826, height: 451.5, thickness: 6 };
const product = { ...component, id: 'csv:1:53', is_documented_missing: true, source_item_code: 'GALZ.0000012466',
  source_description: 'PTA INF ESQ GALZ 431.5X806X21 806X431.5X21X431,5MM', piece_name: 'PTA INF ESQ GALZ', width: undefined, height: undefined, thickness: undefined };

describe('composição lida da origem PCP', () => {
  it('identifica o par de origem sem alterar peças ou presumir montagem concluída', () => {
    const rows = [row(1, 6, { program: 'PROG-CAPA' }), row(2, 15)];
    const before = JSON.stringify(rows);
    const result = buildPieceConstruction(component, rows, rows[0]);
    expect(result).toMatchObject({ family: 'gallardo', role: 'Componente separado', match: 'source', ambiguous: false });
    expect(result.groups[0]).toMatchObject({ complete: true, thickness: 21, mounted: [] });
    expect(result.groups[0].components.map(r => r.dimensions)).toEqual([[826, 451.5, 6], [826, 451.5, 15]]);
    expect(result.groups[0].components[0].programA).toBe('PROG-CAPA');
    expect(result.groups[0].components[1].programA).toBe('');
    expect(JSON.stringify(rows)).toBe(before);
  });
  it('mantém os dois pares candidatos para portas esquerda/direita de mesma medida', () => {
    const rows = [row(1, 6), row(2, 15), row(3, 6, { group: '4640' }), row(4, 15, { group: '4640' })];
    const result = buildPieceConstruction(product, rows);
    expect(result).toMatchObject({ role: 'Produto montado', dimensions: [431.5, 806, 21], match: 'dimensions', ambiguous: true });
    expect(result.groups.map(g => g.reference)).toEqual(['4667', '4640']);
  });
  it('não mistura pedidos, lotes, projetos ou grupos sem identificador', () => {
    const rows = [row(1, 6), row(2, 15, { project: 'Sala' }), row(3, 15, { batch: 'other-batch' }),
      row(4, 15, { cells: { 28: 'other-order' } }), row(5, 6, { cells: { 31: '' } }), row(6, 15, { cells: { 31: '' } })];
    const result = buildPieceConstruction(component, rows, rows[0]);
    expect(result.groups).toHaveLength(1);
    expect(result.groups[0].complete).toBe(false);
    expect(result.groups[0].components).toHaveLength(1);
  });
  it('não usa imagem ou código do item como programa de usinagem', () => {
    const a = row(1, 6, { cells: { 23: 'C:\\Imagens\\FAKE-PROGRAM.BMP' } });
    expect(buildPieceConstruction(component, [a, row(2, 15)], a).groups[0].components[0].programA).toBe('');
  });
  it('Sorrento de 18 mm permanece incompleto sem as duas capas de 6 mm', () => {
    const p = { ...component, piece_name: 'PTA SORRENTO LINEAR', thickness: 18 };
    const a = row(1, 18, { cells: { 11: 'PTA SORRENTO LINEAR', 13: 'SOR03.001' } });
    const result = buildPieceConstruction(p, [a], a);
    expect(result.role).toBe('Componente separado');
    expect(result.expected).toBe('6 + 18 + 6 = 30 mm');
    expect(result.groups[0]).toMatchObject({ complete: false, thickness: 30 });
    expect(result.groups[0].missing).toMatch(/duas capas de 6 mm/);
  });
  it('Sorrento exige duas capas e um núcleo, com a mesma medida', () => {
    const p = { ...component, piece_name: 'PTA SORRENTO', thickness: 18 };
    const rows = [row(1, 18), row(2, 6), row(3, 6)];
    expect(buildPieceConstruction(p, rows, rows[0]).groups[0].complete).toBe(true);
    rows[2].raw_cells[5] = '830';
    expect(buildPieceConstruction(p, rows, rows[0]).groups[0].complete).toBe(false);
  });
  it('Tamburato separa o registro final de 42 mm das capas e indica a estrutura de 30 mm', () => {
    const p = { ...component, piece_name: 'TAMBURATO 2302X42X200MM', piece_code: 'TAMB01.14389', width: 2302, height: 200, thickness: 42 };
    const a = row(1, 42, { cells: { 5: '2302', 6: '200', 10: 'MDF CRU 2750X1850X30MM', 11: p.piece_name, 13: p.piece_code } });
    const b = row(2, 6, { cells: { 5: '2322', 6: '220', 11: 'CHAPA TAMBURATO 6MM', 13: 'PTB01.18010' } });
    const c = row(3, 6, { cells: { 5: '2322', 6: '220', 11: 'CHAPA TAMBURATO 6MM', 13: 'PTB01.18011' } });
    const result = buildPieceConstruction(p, [a, b, c], a);
    expect(result.role).toBe('Produto montado');
    expect(result.groups[0]).toMatchObject({ complete: true, thickness: 42, structure: 30 });
    expect(result.groups[0].mounted).toHaveLength(1);
    expect(result.groups[0].components).toHaveLength(2);
  });
  it('não associa vidro com diferença de 200 mm nem escolhe dimensão ambígua', () => {
    const p = { ...product, source_item_code: 'GALZV.001', piece_name: 'PTA GALZ VIDRO', source_description: '376.5X1016X21' };
    const a = row(1, 6, { cells: { 5: '1216', 6: '576.5', 11: 'GALLARDO VIDRO' } });
    expect(buildPieceConstruction(p, [a]).groups).toHaveLength(0);
  });
  it('retém origem ambígua em vez de aceitar linhas duplicadas', () => {
    const a = row(1, 6);
    expect(() => buildPieceConstruction(component, [a, a], a)).toThrow(/Mais de uma origem/);
    expect(constructionFamily({ piece_name: 'TRAVESSA MARANELO' })).toBeNull();
  });
});

describe('travessas Maranelo no fluxo comum', () => {
  it('remove travessas da fila liberada mantendo a porta Maranelo', () => {
    const common={lot_id:'lot',current_stage:'joinery',status:'in_progress',route_steps:['cut','joinery']};
    const result=groupReadyJoineryPieces([{...common,id:'t',piece_name:'TRAVESSA MARANELO'},{...common,id:'p',piece_name:'PTA MARANELO'}],[{id:'lot'}]);
    expect(result.flatMap(l=>l.lot_items).map(p=>p.id)).toEqual(['p']);
  });
  it('importa travessa sem etiqueta seguindo AA em vez de inferir Marcenaria', () => {
    const cols=Array(33).fill('');
    Object.assign(cols,{11:'TRAVESSA MARANELLO BORDO 1',13:'MAR01.123',25:'16033',26:'CORTAR-BORDEAR',28:'147459'});
    expect(pcpRowIdentity(cols,1)).toMatchObject({routedWithoutLabel:true,manualJoinery:false,errors:[]});
  });
  it.each(['MARANELO', 'MARANELLO'])('não destaca %s nem infere marcenaria de flags antigos quando o roteiro é corte/bordo', name => {
    const p = { piece_name: `TRAVESSA ${name} BORDO 1`, length: 600, width: 47, quantity: 1,
      route_steps: ['Corte', 'Bordo'], manual_joinery: true, requires_joinery: true };
    expect(classifyConsultationPiece(p).categories).toEqual([]);
    expect(isCommonMaranelloCrosspiece(p)).toBe(true);
    expect(p.route_steps).toEqual(['Corte', 'Bordo']);
  });
  it('preserva portas Maranelo e o histórico da travessa sem destaque de Marcenaria', () => {
    const base = { length: 600, width: 300, quantity: 1 };
    expect(classifyConsultationPiece({ ...base, piece_name: 'PTA MARANELO' }).categories).toEqual(['maranello', 'joinery']);
    const historic = { ...base, piece_name: 'TRAVESSA MARANELO', route_steps: ['cut', 'joinery'] };
    expect(classifyConsultationPiece(historic).categories).toEqual([]);
    expect(historic.route_steps).toEqual(['cut', 'joinery']);
  });
});
