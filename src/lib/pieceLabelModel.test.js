import { describe, expect, it } from 'vitest';
import { buildPieceLabelData, selectPieceLabels } from './pieceLabelModel';
import { decorateConsultationPieces } from './orderConsultationModel.mjs';

const p = (i, extra = {}) => ({ id: String(i), traceability_code: String(i).padStart(8, '0'), pcp_import_batch_id: 'batch',
  piece_name: 'PAINEL EDI', is_active: true, quantity: 1, length: 700, width: 590, thickness: 15,
  material: 'MDF CINZA FÓSSIL 2F 2750X1850X15MM', color: '0', order_number: '00143364', general_lot_code: '015783',
  environment: 'COZINHA', customer_name: 'Cliente Árvore', route_steps: ['cut', 'edge', 'cnc'], completed_steps: [], ...extra });
const input = rows => ({ sector: { id: 'LSM' }, generatedAt: '2026-10-16T12:00:00Z', filters: {}, snapshot: {
  found: true, sector_id: 'LSM', target: { kind: 'order', code: '00143364' }, as_of: '2026-10-16T11:00:00Z', rows: decorateConsultationPieces(rows),
} });
describe('Modelo de etiquetas reais', () => {
  it('não identifica reposição nas observações e mantém os avisos de bloqueio', () => {
    const data = buildPieceLabelData({ pieces: [p(1, { is_replacement: true }), p(2, { is_replacement: true, is_blocked: true, block_reason: 'Conferir medida' })], generatedAt: new Date(), start: 1, total: 2 });
    expect(data.map(label => label.OBS)).toEqual(['—', 'BLOQUEADA: Conferir medida']);
  });
  it('selects a bounded range across all filtered rows and captures an immutable snapshot', () => {
    const source = input(Array.from({ length: 260 }, (_, i) => p(i + 1)));
    const selection = selectPieceLabels(source, { start: 201, end: 260 });
    expect(selection.pieces).toHaveLength(60); expect(selection.pieces[0].id).toBe('201');
    source.snapshot.rows[200].route_steps.push('joinery'); expect(selection.pieces[0].route_steps).not.toContain('joinery');
    expect(selection.filename).toContain('201-260.pdf');
  });
  it('rejects documentary CSV identities even when dimensions or an identifier are present', () => {
    const source = p(1, { is_documented_missing: true, source_only: false });
    expect(() => selectPieceLabels(input([source]))).toThrow('peças físicas do PCP');
    expect(() => buildPieceLabelData({ pieces: [source], generatedAt: new Date(), start: 1, total: 1 })).toThrow('peças físicas do PCP');
  });
  it('uses the existing category, status and replacement filters', () => {
    const source = input([p(1), p(2, { piece_name: 'Sorrento', is_replacement: true }), p(3, { piece_name: 'Sorrento' })]);
    source.filters = { category: 'sorrento', population: 'replacement', status: 'pending' };
    expect(() => selectPieceLabels(source)).toThrow(/fluxo de Reposição/);
    source.filters.population = 'original';
    expect(selectPieceLabels(source).pieces.map(x => x.id)).toEqual(['3']);
  });
  it('rejects invalid ranges, excessive batches, empty filters and another sector', () => {
    const source = input(Array.from({ length: 250 }, (_, i) => p(i + 1)));
    for (const range of [{ start: 0 }, { end: 251 }, { end: 201 }, { start: 1.5 }, { start: 10, end: 9 }]) expect(() => selectPieceLabels(source, range)).toThrow(/intervalo/);
    expect(() => selectPieceLabels(input([]))).toThrow(/intervalo/);
    expect(() => selectPieceLabels({ ...source, sector: { id: 'CS' } })).toThrow(/setor atual/);
  });
  it('keeps customer, dimensions, material, finish, route order and complete codes from the piece', () => {
    const source = input([p(1, { machining_code: 'LAT01.0007262', edge_front: 'B1', grain_direction: 'horizontal', module_name: 'MOD-REAL' })]);
    const cells = Array(33).fill(''); cells[15] = 'LAT01.0007262'; cells[31] = '00954';
    const [label] = buildPieceLabelData(selectPieceLabels(source), [{ batch_id: 'batch', barcode_normalized: '00000001', raw_cells: cells, normalized_payload: { customer: 'Outro cliente', moduleName: 'OUTRO', lineSequence: '0012' } }]);
    expect(label).toMatchObject({ PEDIDO: '00143364', LOTE: '015783', CLIENTE: 'Cliente Árvore', SEQ_PCP: '0012', ID_PCP: '00954', MODULO: 'MOD-REAL',
      MEDIDAS_MM: { C: 700, L: 590, E: 15 }, MATERIAL: 'MDF', MATERIA_PRIMA: 'MDF CINZA FÓSSIL 2F 2750X1850X15MM', COR: 'CINZA FÓSSIL',
      USINAGEM: 'LAT01.0007262', USINAGEM_LADO_A: 'LAT01.0007262', USINAGEM_LADO_B: '', RASTREABILIDADE: '00000001', BORDAS: { F: 'B1' }, VEIO: 'horizontal', DESENHO: 'Esquema dimensional',
      ROTEIRO: ['Corte', 'Borda', 'Usinagem'] });
    expect(label.EMITIDA_EM).toContain('09:00:00');
  });
  it('never uses data from a different import batch or machining-code collision', () => {
    const [label] = buildPieceLabelData(selectPieceLabels(input([p(1)])), [{ batch_id: 'other', barcode_normalized: '00000001', raw_cells: ['wrong'], normalized_payload: { lineSequence: '9999' } }]);
    expect(label.SEQ_PCP).toBe('Não informada'); expect(label.ID_PCP).toBe('Não informado');
    const row = { batch_id: 'batch', barcode_normalized: '00000001' };
    expect(() => buildPieceLabelData(selectPieceLabels(input([p(1)])), [row, row])).toThrow(/Mais de uma origem/);
  });
  it('does not invent a physical tracking barcode for unlabelled items or substitute sheet dimensions', () => {
    const [label] = buildPieceLabelData(selectPieceLabels(input([p(1, { traceability_code: 'PCP-SEM-ETIQUETA-15587-143364-P01-10', machining_code: 'P01', color: 'COR CAVA BRANCA' })])));
    expect(label.RASTREABILIDADE).toBe(''); expect(label.IDENTIFICACAO_INTERNA).toContain('PCP-SEM-ETIQUETA');
    expect(label.CAVA).toBe('BRANCA'); expect(label.COR).toBe('CINZA FÓSSIL');
    expect(() => buildPieceLabelData(selectPieceLabels(input([p(1, { length: null })])))).toThrow(/dimensões|comprimento/);
  });
  it('uses column L dimensions and keeps side A/P and side B/Q programs apart from column N', () => {
    const cells = Array(33).fill(''); cells[11] = 'FUNDO 2500X986.5X6X986,5MM'; cells[15] = 'FUN01023A'; cells[16] = 'FUN01023B';
    const [label] = buildPieceLabelData({ pieces: [p(1)], generatedAt: new Date(), start: 1, total: 1 }, [{ batch_id: 'batch', barcode_normalized: '00000001', raw_cells: cells }]);
    expect(label).toMatchObject({ MEDIDAS_MM: { C: 2500, L: 986.5, E: 6 }, ORIGEM_MEDIDAS: 'description', USINAGEM_LADO_A: 'FUN01023A', USINAGEM_LADO_B: 'FUN01023B' });
  });
});
