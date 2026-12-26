import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ sectorRuntime: {} }));
vi.mock('./pcpImageMatching.mjs', () => ({}));
vi.mock('./pcpDiagramClient', () => ({}));

const { createImageInsertBatcher } = await import('./pcpImageService');

const row = key => ({ batch_id: 'b1', file_key: key });
const echo = rows => rows.map(item => ({ id: `id-${item.file_key}`, ...item }));

describe('createImageInsertBatcher', () => {
  it('registers the rows in flight with one request', async () => {
    const insertRows = vi.fn(async rows => echo(rows));
    const batcher = createImageInsertBatcher(insertRows, { size: 3, delay: 1000 });
    const saved = await Promise.all(['A.PNG', 'B.PNG', 'C.PNG'].map(key => batcher.add(row(key))));
    expect(insertRows).toHaveBeenCalledTimes(1);
    expect(insertRows.mock.calls[0][0].map(item => item.file_key)).toEqual(['A.PNG', 'B.PNG', 'C.PNG']);
    expect(saved.map(item => item.id)).toEqual(['id-A.PNG', 'id-B.PNG', 'id-C.PNG']);
  });

  it('flushes a partial batch after the wait and matches rows by file key', async () => {
    vi.useFakeTimers();
    try {
      const insertRows = vi.fn(async rows => echo(rows).reverse());
      const batcher = createImageInsertBatcher(insertRows, { size: 8, delay: 200 });
      const pending = Promise.all([batcher.add(row('A.PNG')), batcher.add(row('B.PNG'))]);
      expect(insertRows).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      const saved = await pending;
      expect(insertRows).toHaveBeenCalledTimes(1);
      expect(saved.map(item => item.file_key)).toEqual(['A.PNG', 'B.PNG']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a failed batch row by row so only the bad file fails', async () => {
    const insertRows = vi.fn(async rows => {
      if (rows.some(item => item.file_key === 'BAD.PNG')) throw new Error('violates row-level security policy');
      return echo(rows);
    });
    const batcher = createImageInsertBatcher(insertRows, { size: 3, delay: 1000 });
    const results = await Promise.allSettled(['A.PNG', 'BAD.PNG', 'C.PNG'].map(key => batcher.add(row(key))));
    expect(results.map(item => item.status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
    expect(results[1].reason.message).toContain('row-level security');
    expect(insertRows).toHaveBeenCalledTimes(4);
  });

  it('does not retry when the sector context changed', async () => {
    const stop = Object.assign(new Error('A conta ou o setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' });
    const insertRows = vi.fn(async () => { throw stop; });
    const batcher = createImageInsertBatcher(insertRows, { size: 2, delay: 1000 });
    const results = await Promise.allSettled([batcher.add(row('A.PNG')), batcher.add(row('B.PNG'))]);
    expect(results.every(item => item.status === 'rejected' && item.reason === stop)).toBe(true);
    expect(insertRows).toHaveBeenCalledTimes(1);
  });

  it('rejects a row the database did not return', async () => {
    const insertRows = vi.fn(async rows => echo(rows).filter(item => item.file_key !== 'B.PNG'));
    const batcher = createImageInsertBatcher(insertRows, { size: 2, delay: 1000 });
    const results = await Promise.allSettled([batcher.add(row('A.PNG')), batcher.add(row('B.PNG'))]);
    expect(results.map(item => item.status)).toEqual(['fulfilled', 'rejected']);
  });

  it('never sends the same file key twice in one request', async () => {
    const insertRows = vi.fn(async rows => echo(rows));
    const batcher = createImageInsertBatcher(insertRows, { size: 8, delay: 1000 });
    const first = batcher.add(row('A.PNG'));
    const second = batcher.add(row('A.PNG'));
    batcher.flush();
    await Promise.all([first, second]);
    expect(insertRows.mock.calls.map(call => call[0].length)).toEqual([1, 1]);
  });
});
