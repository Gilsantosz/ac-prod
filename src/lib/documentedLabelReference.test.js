import { expect, it, vi } from 'vitest';
import { consultationLabelRows, documentedReferenceDimensions, documentedReferencePreview } from './documentedLabelReference.mjs';

it('suggests the repeated product axes for the real tamburato description without changing it', () => {
  const row = { source_description: 'TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO' };
  expect(documentedReferenceDimensions(row)).toEqual({ length: 1436, width: 215, thickness: 42 });
  expect(documentedReferencePreview({ ...row, traceability_code: 'wrong', machining_side_a: 'wrong', pcp_import_batch_id: 'wrong' })).toMatchObject({
    length: 1436, width: 215, thickness: 42, traceability_code: '', machining_side_a: '', pcp_import_batch_id: null,
  });
});

it.each(['PRODUTO SEM MEDIDAS', '381.5X6X6X692MM', 'PRODUTO 100X200X18MM OUTRO 900X400X15X400MM'])('leaves ambiguous dimensions unknown: %s', source_description => {
  expect(documentedReferenceDimensions({ source_description })).toEqual({ length: null, width: null, thickness: null });
});

it('uses only the reviewed dimensions, including deliberately blank fields', () => {
  expect(documentedReferenceDimensions({ source_description: 'PEÇA 100X200X18MM' }, { length: '', width: 215, thickness: 42 })).toEqual({ length: null, width: 215, thickness: 42 });
});

it('keeps physical components and all unresolved CSV products with one physical resolution call', () => {
  const a = { id: 'a' }, b = { id: 'b' };
  const rows = [{ id: 'csv1', is_documented_missing: true, physical_piece_ids: ['a', 'b'], physical_root_piece_ids: ['a', 'b'] },
    { id: 'csv2', is_documented_missing: true, physical_piece_ids: [], physical_root_piece_ids: [] }];
  const resolve = vi.fn(() => [a, b]);
  expect(consultationLabelRows(rows, null, resolve)).toEqual([a, b, rows[1]]);
  expect(resolve).toHaveBeenCalledOnce();
  expect(() => consultationLabelRows(rows, ['unavailable'], resolve)).toThrow(/seleção mudou/);
});
