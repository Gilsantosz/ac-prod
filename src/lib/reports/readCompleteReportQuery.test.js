import { expect, it, vi } from 'vitest';
import { readCompleteReportQuery } from './readCompleteReportQuery';
function query(rows) {
  const q = { order: vi.fn(() => q), range: vi.fn(async (from, to) => ({ data: rows.slice(from, to + 1) })) }; return q;
}
it('reads beyond the API 1000-row cap including the last partial page', async () => {
  const rows = Array.from({ length: 1541 }, (_, id) => ({ id, produced: 2 })), q = query(rows);
  const actual = await readCompleteReportQuery(q);
  expect(actual).toHaveLength(1541); expect(actual.reduce((sum, row) => sum + row.produced, 0)).toBe(3082);
  expect(q.range.mock.calls).toEqual([[0,499],[500,999],[1000,1499],[1500,1999]]);
  expect(q.order).toHaveBeenCalledOnce();
});
it('never returns partial totals when a later page fails', async () => {
  const q = query(Array.from({ length: 1500 }, (_, id) => ({ id })));
  q.range.mockResolvedValueOnce({ data: Array.from({ length: 500 }, (_, id) => ({ id })) }).mockResolvedValueOnce({ error: new Error('offline') });
  await expect(readCompleteReportQuery(q)).rejects.toThrow('offline');
});
it('detects repeated pages and an exceeded bound', async () => {
  const rows = Array.from({ length: 500 }, (_, id) => ({ id })), q = query(rows);
  q.range.mockResolvedValue({ data: rows });
  await expect(readCompleteReportQuery(q)).rejects.toThrow('mudaram');
  await expect(readCompleteReportQuery(query(rows), { maxRows: 100 })).rejects.toThrow('limite');
});
