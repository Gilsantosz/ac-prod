import { describe, expect, it } from 'vitest';
import { buildMissingConsultationSnapshot, physicalMissingConsultationRows } from './consultationMissingSelection.mjs';
import { buildConsultationView, decorateConsultationPieces, filterConsultationRows } from './orderConsultationModel.mjs';
import { pieceMachining } from './pieceMachining.mjs';

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const rows = Array.from({ length: 155 }, (_, n) => ({ id: id(n + 1), is_replacement: false }));
const snapshot = { found: true, rows, target: { description: 'Lote 15921' } };
const selection = ids => ({ import_id: id(900), state: 'preview', file_name: 'faltantes.csv', missing_count: ids.length,
  missing_piece_ids: ids, missing_root_piece_ids: ids });

describe('complete missing-piece projection', () => {
  it('includes IDs beyond the 100-row panel page and keeps original object identities', () => {
    const result = buildMissingConsultationSnapshot(snapshot, selection([id(1), id(151), id(155)]));
    expect(result.snapshot.rows).toEqual([rows[0], rows[150], rows[154]]);
    expect(result.snapshot.rows[0]).toBe(rows[0]);
    expect(result.snapshot.target.description).toContain('Prévia de faltantes');
    expect(snapshot.rows).toHaveLength(155);
    expect(result.unavailableOriginals).toBe(0);
  });
  it('returns a genuine empty missing list without falling back to the whole lot', () => {
    expect(buildMissingConsultationSnapshot(snapshot, selection([])).snapshot.rows).toEqual([]);
  });
  it.each([
    { missing_count: 2 }, { missing_root_piece_ids: [id(1), id(1)], missing_count: 2 },
    { missing_piece_ids: ['not-an-id'] }, { state: 'unknown' }, { import_id: '' },
  ])('rejects incomplete or malformed ID lists: %j', change => {
    expect(() => buildMissingConsultationSnapshot(snapshot, { ...selection([id(1)]), ...change })).toThrow('lista completa');
  });
  it('preserves replacement rows separately and reports originals unavailable instead of substituting unrelated pieces', () => {
    const replacement = { id: id(800), is_replacement: true };
    const data = { ...snapshot, rows: [replacement] };
    const spec = { ...selection([id(1)]), missing_piece_ids: [replacement.id], state: 'completed' };
    const result = buildMissingConsultationSnapshot(data, spec);
    expect(result.snapshot.rows).toEqual([replacement]);
    expect(result.unavailableOriginals).toBe(1);
    expect(result.snapshot.target.description).toContain('Faltantes confirmados');
  });
  it('changes the selection key for another import and another missing group in the same import', () => {
    const a = buildMissingConsultationSnapshot(snapshot, selection([id(1)]));
    const b = buildMissingConsultationSnapshot(snapshot, { ...selection([id(1)]), import_id: id(901) });
    const c = buildMissingConsultationSnapshot(snapshot, selection([id(2)]));
    expect(a.selectionKey).not.toBe(b.selectionKey);
    expect(a.selectionKey).not.toBe(c.selectionKey);
  });
});

const physical = (n, changes = {}) => decorateConsultationPieces([{
  id: id(n), traceability_code: `PCP-${n}`, piece_name: `PEÇA PCP ${n}`, quantity: 1,
  is_active: true, is_replacement: false, length: 500, width: 200, thickness: 18,
  route_steps: ['cut'], completed_steps: [], ...changes,
}])[0];
const source = (n, changes = {}) => ({
  source_row: n + 2, order_number: '146482', lot_code: '15926', source_identifier: null,
  source_machining: `ITEM-${n}`, source_description: `PRODUTO INFORMADO ${n}`, source_customer: 'CLIENTE SINTÉTICO',
  source_quantity: 1, match_method: 'order_scope', physical_piece_ids: [], physical_root_piece_ids: [], ...changes,
});
const documentedSelection = (items, changes = {}) => {
  const pieces = [...new Set(items.flatMap(row => row.physical_piece_ids))];
  const roots = [...new Set(items.flatMap(row => row.physical_root_piece_ids))];
  const quantity = items.reduce((sum, row) => sum + row.source_quantity, 0);
  return { ...selection(pieces), missing_root_piece_ids: roots, file_name: 'faltantes-15926-sintetico.csv',
    source_items: items, source_items_complete: true, source_item_count: items.length,
    source_unknown_quantity_count: 0, source_quantity_total: quantity,
    source_row_count: items.length, declared_missing_quantity: quantity,
    external_missing_count: items.filter(row => !row.physical_piece_ids.length).reduce((sum, row) => sum + row.source_quantity, 0), ...changes };
};
const physicalSnapshot = physicalRows => ({ ...snapshot, rows: physicalRows, target: { kind: 'general_lot', code: '15926' } });

describe('official CSV source population', () => {
  it('shows 18 source records and 19 missing pieces without inventing the 18 external physical identities', () => {
    const p = physical(1);
    const items = Array.from({ length: 18 }, (_, n) => source(n));
    items[0] = source(0, { source_description: 'PORTA PIVOTANTE SINTÉTICA' });
    items[1] = source(1, { source_machining: 'CNA01', source_description: 'CANTO ARREDONDADO SINTÉTICO', source_quantity: 2 });
    items[17] = source(17, { match_method: 'order_item', physical_piece_ids: [p.id], physical_root_piece_ids: [p.id] });
    const spec = documentedSelection(items, { state: 'completed', order_scope_missing_count: 18 });
    const result = buildMissingConsultationSnapshot(physicalSnapshot([p]), spec);
    const view = buildConsultationView(result.snapshot, { pageSize: 3 });
    expect(view.summary.quantity).toBe(19);
    expect(view.summary.records).toBe(18);
    expect(view.filtered_quantity).toBe(19);
    expect(view.filtered_records).toBe(18);
    expect(view.rows).toHaveLength(3);
    expect(result.documentedRows.map(row => row.source_row)).toEqual(items.map(row => row.source_row));
    expect(result.documentedRows[1]).toMatchObject({ source_item_code: 'CNA01', quantity: 2, counted_quantity: 2 });
    expect(result.documentedRows.filter(row => row.source_only)).toHaveLength(17);
    expect(result.physicalSnapshot.rows).toEqual([p]);
    expect(spec.missing_count).toBe(1);
    expect(spec.external_missing_count).toBe(18);
    expect(physicalMissingConsultationRows(result, result.documentedRows)).toEqual([p]);
    expect(result.documentedRows[0]).toMatchObject({
      id: `csv:${id(900)}:2`, source_file_name: spec.file_name, source_import_id: spec.import_id,
      source_only: true, physical_identity_available: false, customer_name: 'CLIENTE SINTÉTICO',
      order_number: '146482', general_lot_code: '15926',
      progress: { state: 'pending', required_steps: [], pending_steps: [], source: 'official_missing_csv' },
    });
    for (const row of result.documentedRows.filter(row => row.source_only)) {
      expect(row.traceability_code).toBeUndefined();
      expect(row.machining_side_a).toBeUndefined();
      expect(row.machining_side_b).toBeUndefined();
      expect(row.route_steps).toBeUndefined();
      expect(row.length).toBeUndefined();
      expect(pieceMachining(row).machiningCode).toBe('');
    }
  });

  it('keeps repeated descriptions and different Item/order records separate in their original CSV order', () => {
    const a = source(0, { source_description: 'MESMA DESCRIÇÃO', source_machining: 'ITEM-A' });
    const b = source(1, { source_description: 'MESMA DESCRIÇÃO', source_machining: 'ITEM-B', order_number: '146507' });
    const spec = documentedSelection([b, a]);
    const result = buildMissingConsultationSnapshot(physicalSnapshot([]), spec);
    expect(result.documentedRows.map(row => [row.source_row, row.source_item_code, row.order_number])).toEqual([
      [2, 'ITEM-A', '146482'], [3, 'ITEM-B', '146507'],
    ]);
    expect(new Set(result.documentedRows.map(row => row.id)).size).toBe(2);
  });

  it('keeps declared group quantities and manual components separate without multiplying source products', () => {
    const pieces = Array.from({ length: 5 }, (_, n) => physical(n + 1));
    const items = [
      source(0, { source_quantity: 2, match_method: 'order_item_group', physical_piece_ids: [id(1), id(2)], physical_root_piece_ids: [id(1), id(2)] }),
      source(1, { source_quantity: 1, match_method: 'manual_components', physical_piece_ids: [id(3), id(4), id(5)], physical_root_piece_ids: [id(3), id(4), id(5)] }),
    ];
    const result = buildMissingConsultationSnapshot(physicalSnapshot(pieces), documentedSelection(items));
    expect(buildConsultationView(result.snapshot).summary).toMatchObject({ records: 2, quantity: 3 });
    expect(result.documentedRows.map(row => row.quantity)).toEqual([2, 1]);
    expect(result.documentedRows.every(row => row.physical_identity_available === false)).toBe(true);
    expect(result.documentedRows.every(row => row.length === undefined && row.traceability_code === undefined)).toBe(true);
    expect(physicalMissingConsultationRows(result, result.documentedRows)).toEqual(pieces);
    expect(physicalMissingConsultationRows(result, result.documentedRows, [result.documentedRows[1].id])).toEqual(pieces.slice(2));
  });

  it('enriches only a strong one-to-one authorized physical match while source names and counts stay canonical', () => {
    const p = physical(1, { piece_name: 'NOME NO PCP', customer_name: 'CLIENTE PCP', completed_steps: ['cut'],
      machining_side_a: 'PROGRAMA-A-REAL', machining_side_b: 'PROGRAMA-B-REAL' });
    const item = source(0, { source_description: 'NOME NO RELATÓRIO', source_customer: 'CLIENTE DO RELATÓRIO',
      source_identifier: 'IDENTIFICADOR DA ORIGEM', match_method: 'order_item', physical_piece_ids: [p.id], physical_root_piece_ids: [p.id] });
    const result = buildMissingConsultationSnapshot(physicalSnapshot([p]), documentedSelection([item]));
    const doc = result.documentedRows[0];
    expect(doc).toMatchObject({ piece_name: 'NOME NO RELATÓRIO', customer_name: 'CLIENTE DO RELATÓRIO', quantity: 1,
      length: 500, traceability_code: 'PCP-1', source_identifier: 'IDENTIFICADOR DA ORIGEM',
      physical_identity_available: true, physical_progress: { state: 'completed' }, progress: { state: 'pending' } });
    expect(pieceMachining(doc)).toMatchObject({ machiningSideA: 'PROGRAMA-A-REAL', machiningSideB: 'PROGRAMA-B-REAL' });
    expect(doc.id).not.toBe(p.id);
    expect(result.physicalSnapshot.rows[0]).toBe(p);
    expect(p.piece_name).toBe('NOME NO PCP');
    expect(p.progress.state).toBe('completed');
  });

  it('never enriches from a physical identity absent from the authorized snapshot', () => {
    const unrelated = physical(99, { machining_side_a: 'HIDDEN-PROGRAM' });
    const item = source(0, { match_method: 'order_item', physical_piece_ids: [id(1)], physical_root_piece_ids: [id(1)] });
    const result = buildMissingConsultationSnapshot(physicalSnapshot([unrelated]), documentedSelection([item]));
    expect(result.unavailableOriginals).toBe(1);
    expect(result.documentedRows[0]).toMatchObject({ source_only: true, physical_identity_available: false });
    expect(result.documentedRows[0].machining_side_a).toBeUndefined();
    expect(physicalMissingConsultationRows(result, result.documentedRows)).toEqual([]);
  });

  it('preserves replacements as a separate population and never substitutes a replacement for a source document label', () => {
    const replacement = physical(800, { is_replacement: true });
    const item = source(0, { match_method: 'order_item', physical_piece_ids: [replacement.id], physical_root_piece_ids: [id(1)] });
    const result = buildMissingConsultationSnapshot(physicalSnapshot([replacement]), documentedSelection([item]));
    expect(filterConsultationRows(result.snapshot, { population: 'original' })).toEqual(result.documentedRows);
    expect(filterConsultationRows(result.snapshot, { population: 'replacement' })).toEqual([replacement]);
    expect(physicalMissingConsultationRows(result, result.documentedRows)).toEqual([]);
    expect(physicalMissingConsultationRows(result, [replacement])).toEqual([replacement]);
  });

  it('includes 155 source records independently of panel pages and keeps totals across compact and expanded views', () => {
    const items = Array.from({ length: 155 }, (_, n) => source(n));
    const result = buildMissingConsultationSnapshot(physicalSnapshot([]), documentedSelection(items));
    for (const pageSize of [3, 50, 100]) {
      const view = buildConsultationView(result.snapshot, { pageSize });
      expect(view.summary.quantity).toBe(155);
      expect(view.filtered_records).toBe(155);
      expect(view.rows).toHaveLength(pageSize);
    }
    expect(result.documentedRows.at(-1).source_row).toBe(156);
    expect(filterConsultationRows(result.snapshot)).toHaveLength(155);
    expect(physicalMissingConsultationRows(result, result.documentedRows)).toEqual([]);
  });

  it('uses documented quantities for category and pending filters without inferring category or dimensions from item codes', () => {
    const items = [
      source(0, { source_description: 'PORTA PIVOTANTE SINTÉTICA', source_quantity: 2 }),
      source(1, { source_description: 'PORTA GALZ 2000X1900X30MM', source_machining: 'GALZ.123', source_quantity: 3 }),
    ];
    const result = buildMissingConsultationSnapshot(physicalSnapshot([]), documentedSelection(items));
    const view = buildConsultationView(result.snapshot);
    expect(view.summary.categories).toMatchObject({ pivotante: 2, joinery: 2, gallardo: 0, large: 0 });
    expect(view.summary.special_pending_quantity).toBe(2);
    expect(buildConsultationView(result.snapshot, { category: 'pivotante', status: 'pending' })).toMatchObject({ filtered_quantity: 2, filtered_records: 1 });
    expect(filterConsultationRows(result.snapshot, { status: 'completed' })).toEqual([]);
    expect(result.documentedRows[1].length).toBeUndefined();
  });

  it('keeps zero source rows at zero and changes the key when file state, source identity or quantity changes', () => {
    const empty = buildMissingConsultationSnapshot(physicalSnapshot([physical(1)]), documentedSelection([]));
    expect(empty.snapshot.rows).toEqual([]);
    expect(empty.documented).toBe(true);
    const a = documentedSelection([source(0)]);
    const key = buildMissingConsultationSnapshot(physicalSnapshot([]), a).selectionKey;
    for (const change of [{ state: 'completed' }, { file_name: 'outro.csv' }, { import_id: id(901) }]) {
      expect(buildMissingConsultationSnapshot(physicalSnapshot([]), { ...a, ...change }).selectionKey).not.toBe(key);
    }
    const b = documentedSelection([source(0, { source_quantity: 2 })]);
    expect(buildMissingConsultationSnapshot(physicalSnapshot([]), b).selectionKey).not.toBe(key);
  });

  it.each([
    { source_items_complete: false }, { source_row_count: 2 }, { declared_missing_quantity: 2 },
    { source_item_count: 2 }, { source_quantity_total: null }, { source_unknown_quantity_count: 1 },
    { source_items: null },
    { external_missing_count: 0 }, { order_scope_missing_count: 0 }, { outside_pcp_missing_count: 1 },
  ])('rejects an incomplete source rollup rather than showing a physical subset: %j', change => {
    expect(() => buildMissingConsultationSnapshot(physicalSnapshot([]), { ...documentedSelection([source(0)]), ...change })).toThrow('lista completa');
  });

  it.each([null, 0, -1, 1.5, 20001, '2'])('rejects invalid or unknown source quantities: %s', quantity => {
    expect(() => buildMissingConsultationSnapshot(physicalSnapshot([]), documentedSelection([source(0, { source_quantity: quantity })]))).toThrow('lista completa');
  });

  it('rejects repeated source rows, invented physical references, overlapping links and external physical identities', () => {
    const linked = source(0, { match_method: 'order_item', physical_piece_ids: [id(1)], physical_root_piece_ids: [id(1)] });
    const specimens = [
      documentedSelection([source(0), source(0)]),
      { ...documentedSelection([source(0)]), source_items: [linked] },
      documentedSelection([linked, { ...linked, source_row: 3 }]),
      documentedSelection([source(0, { physical_piece_ids: [id(1)], physical_root_piece_ids: [id(1)] })]),
    ];
    for (const specimen of specimens) expect(() => buildMissingConsultationSnapshot(physicalSnapshot([physical(1)]), specimen)).toThrow('lista completa');
  });

  it('rejects legacy responses that declare external products or a quantity inconsistent with their physical-only selection', () => {
    for (const change of [{ order_scope_missing_count: 18 }, { external_missing_count: 18 },
      { outside_pcp_missing_count: 1 }, { declared_missing_quantity: 19 }, { source_row_count: 18 }]) {
      expect(() => buildMissingConsultationSnapshot(physicalSnapshot([physical(1)]), { ...selection([id(1)]), ...change })).toThrow('lista completa');
    }
  });

  it('resolves selected source documents only within the current filter and keeps empty selections empty', () => {
    const p = physical(1);
    const linked = source(0, { match_method: 'order_item', physical_piece_ids: [p.id], physical_root_piece_ids: [p.id] });
    const result = buildMissingConsultationSnapshot(physicalSnapshot([p]), documentedSelection([linked, source(1)]));
    expect(physicalMissingConsultationRows(result, result.documentedRows, [])).toEqual([]);
    expect(physicalMissingConsultationRows(result, result.documentedRows, [result.documentedRows[1].id])).toEqual([]);
    expect(() => physicalMissingConsultationRows(result, [result.documentedRows[0]], [result.documentedRows[1].id])).toThrow('fora dos filtros');
    expect(() => physicalMissingConsultationRows(result, [{ ...result.documentedRows[0] }])).toThrow('lista completa');
    const legacy = buildMissingConsultationSnapshot(physicalSnapshot([p]), selection([p.id]));
    expect(legacy.documented).toBe(false);
    expect(physicalMissingConsultationRows(legacy, legacy.snapshot.rows)).toEqual([p]);
  });
});
