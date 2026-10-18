import { describe, expect, it } from 'vitest';
import { buildMissingConsultationSnapshot } from './consultationMissingSelection.mjs';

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
