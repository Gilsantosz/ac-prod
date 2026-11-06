import { describe, expect, it } from 'vitest';
import { consultationMeasureSequence, formatConsultationMeasures, formatStructuredMeasures, parseConsultationMeasureSearch, matchesConsultationMeasures } from './consultationMeasures.mjs';
import { descriptionDimensions } from './pieceProjectSpecification.mjs';
import { buildConsultationView, decorateConsultationPieces, filterConsultationRows } from './orderConsultationModel.mjs';

const piece = extra => ({ id: 'p', is_active: true, quantity: 1, route_steps: ['cut'], completed_steps: [], length: 96, width: 450, thickness: 15, height: 96, piece_name: 'LATERAL DIREITA GAVETA 450X96X15X96MM FREIJO IMPERIAL', ...extra });
describe('source measurements in lot consultation', () => {
  it('retains all four CSV dimensions in order without rotating or changing the registered cut axes', () => {
    const row = piece({ is_documented_missing: true, physical_identity_available: true, source_description: 'GAVETA 450X96X15X96MM' });
    expect(consultationMeasureSequence(row)).toEqual([450, 96, 15, 96]);
    expect(formatConsultationMeasures(row)).toBe('450 × 96 × 15 × 96 mm');
    expect([row.length, row.width, row.thickness, row.height]).toEqual([96, 450, 15, 96]);
  });
  it('uses the CSV product sequence rather than a different linked component or raw material', () => {
    const row = piece({ source_description: 'PRODUTO 2600X120X18MM', is_documented_missing: true, physical_identity_available: false, material: 'MDF 2750X1850X18MM' });
    expect(formatConsultationMeasures(row)).toBe('2600 × 120 × 18 mm');
    expect(formatConsultationMeasures({ ...row, source_description: 'PRODUTO SEM MEDIDA', piece_name: 'PRODUTO SEM MEDIDA' })).toBe('Não informadas no CSV');
  });
  it('displays an explicit fourth value while keeping the existing ambiguous-axis drawing safeguard', () => {
    const row = piece({ piece_name: 'PEÇA 381,5x6x6x692 mm' });
    expect(formatConsultationMeasures(row)).toBe('381,5 × 6 × 6 × 692 mm');
    expect(descriptionDimensions(row.piece_name)).toBeNull();
  });
  it('uses registered dimensions if no unique source sequence can be identified, without parsing the stock board', () => {
    expect(formatConsultationMeasures(piece({ piece_name: 'PEÇA', material: 'MDF 2750X1850X15MM' }))).toBe('96 × 450 × 15 mm');
    expect(formatConsultationMeasures(piece({ piece_name: 'PEÇA 450x96x15 OU 500x96x15' }))).toBe('96 × 450 × 15 mm');
  });
  it.each(['450x96x15x96', '450 X 96 X 15 X 96 mm', '450 × 96 × 15 × 96', '450,0x96.00x15x96'])('matches equivalent numeric formatting: %s', query => {
    expect(matchesConsultationMeasures(piece(), parseConsultationMeasureSearch(query))).toBe(true);
  });
  it('matches exact single axes and consecutive partial dimensions without treating 96 as 196', () => {
    expect(matchesConsultationMeasures(piece(), parseConsultationMeasureSearch('96'))).toBe(true);
    expect(matchesConsultationMeasures(piece(), parseConsultationMeasureSearch('96x15x96'))).toBe(true);
    expect(matchesConsultationMeasures(piece({ piece_name: 'PEÇA 450x196x15' }), parseConsultationMeasureSearch('96'))).toBe(false);
    expect(matchesConsultationMeasures(piece(), parseConsultationMeasureSearch('96x450x15'))).toBe(false);
  });
  it.each(['450x', '-450x96', '450x0x15', '450xNaNx15', '450x96;drop'])('does not broaden an invalid filter: %s', query => {
    expect(parseConsultationMeasureSearch(query)).toBeNull();
    expect(matchesConsultationMeasures(piece(), parseConsultationMeasureSearch(query))).toBe(false);
  });
  it('filters the complete population before paging and preserves category, situation and replacement scope', () => {
    const rows = Array.from({ length: 120 }, (_, index) => piece({ id: String(index), traceability_code: String(index).padStart(8, '0'), piece_name: index >= 100 ? 'REGUA 2600X120X18MM' : 'PEÇA 450X96X15X96MM', is_replacement: index === 119, completed_steps: index === 118 ? ['cut'] : [] }));
    const snapshot = { found: true, rows: decorateConsultationPieces(rows) };
    const filters = { measureSearch: '2600 x 120 x 18', category: 'regua', status: 'pending', page: 2, pageSize: 10 };
    const view = buildConsultationView(snapshot, filters);
    expect(view.filtered_records).toBe(18); expect(view.rows).toHaveLength(8);
    expect(view.rows[0].id).toBe('110');
    expect(filterConsultationRows(snapshot, filters)).toHaveLength(18);
    expect(view.summary.records).toBe(119);
    expect(buildConsultationView(snapshot, { measureSearch: '999x999x999' }).filtered_records).toBe(0);
  });
});

describe('structured occurrence legend', () => {
  it('shows the three PCP axes for a physical occurrence, never a repeated fourth value', () => {
    const row = { pcp_import_batch_id: 'b', width: 350, height: 152, thickness: 15, length: 152, piece_name: 'LATERAL ESQUERDA GAVETA 350X152X15X152MM' };
    expect(formatStructuredMeasures(row)).toBe('350 × 152 × 15 mm');
    expect(formatStructuredMeasures({ ...row, width: 2180, height: 620, thickness: 6 })).toBe('2180 × 620 × 6 mm');
  });
  it('keeps the CSV source sequence for a CSV-only product', () => {
    const row = { is_documented_missing: true, physical_identity_available: false, source_description: 'GAVETA 450X96X15X96MM', length: 96, width: 450, thickness: 15, height: 96 };
    expect(formatStructuredMeasures(row)).toBe('450 × 96 × 15 × 96 mm');
  });
});
