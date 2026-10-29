import { describe, expect, it } from 'vitest';
import { buildConsultationView, decorateConsultationPieces, filterConsultationRows } from './orderConsultationModel.mjs';

const pieces = count => decorateConsultationPieces(Array.from({ length: count }, (_, index) => ({
  id: `piece-${index}`, traceability_code: String(index).padStart(8, '0'),
  piece_name: 'PRATELEIRA INFERIOR SORRENTO 500X150.75X18MM', quantity: 1,
  length: 500, width: 150.75, thickness: 18, is_active: true,
  route_steps: ['cut', 'edge'], completed_steps: ['cut'],
})));

describe('projeção de consulta preparada por snapshot', () => {
  it('reuses complete totals across pagination and only reads searchable source text when a text/measure filter is requested', () => {
    const rows = pieces(2000); let reads = 0;
    for (const row of rows) {
      const name = row.piece_name;
      Object.defineProperty(row, 'piece_name', { get() { reads += 1; return name; } });
    }
    const snapshot = { found: true, rows };
    const first = buildConsultationView(snapshot);
    const next = buildConsultationView(snapshot, { page: 2 });
    expect(next.summary).toBe(first.summary);
    expect(next.summary.quantity).toBe(2000);
    expect(next.rows[0].traceability_code).toBe('00000050');
    expect(reads).toBe(0);
    const filtered = filterConsultationRows(snapshot, { descriptionSearch: 'pra inf', measureSearch: '500x150' });
    expect(filtered).toHaveLength(2000);
    const afterFilter = reads;
    expect(filterConsultationRows(snapshot, { descriptionSearch: 'pra inf', measureSearch: '500x150' })).toBe(filtered);
    buildConsultationView(snapshot, { page: 3, descriptionSearch: 'pra inf', measureSearch: '500x150' });
    expect(reads).toBe(afterFilter);
  });
  it('recomputes changed canonical data instead of carrying old totals across snapshots', () => {
    const snapshot = { found: true, rows: pieces(2) };
    expect(buildConsultationView(snapshot).summary.quantity).toBe(2);
    const next = { ...snapshot, rows: pieces(3) };
    expect(buildConsultationView(next).summary.quantity).toBe(3);
    expect(buildConsultationView(snapshot).summary.quantity).toBe(2);
  });
  it('retains literal text, progressive decimal measures, replacement populations and invalid measure rejection', () => {
    const rows = pieces(2); rows[1] = { ...rows[1], is_replacement: true };
    const snapshot = { found: true, rows };
    expect(filterConsultationRows(snapshot, { measureSearch: '500x150.7', descriptionSearch: 'pra inf' }).map(row => row.id)).toEqual(['piece-0']);
    expect(filterConsultationRows(snapshot, { population: 'replacement', measureSearch: '500x150,7' }).map(row => row.id)).toEqual(['piece-1']);
    expect(filterConsultationRows(snapshot, { measureSearch: 'invalid' })).toEqual([]);
  });
});
