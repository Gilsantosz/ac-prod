import { describe, expect, it } from 'vitest';
import { fetchCompleteAlertInput } from './alertDiagnosticInput';

function fixture(rows, cap = 500, pageResponse) {
  const ranges = [];
  return { ranges, build: () => {
    const q = { order: () => q, range: async (from, to) => {
      ranges.push([from, to]);
      return pageResponse ? pageResponse(from) : { data: rows.slice(from, Math.min(to + 1, from + cap)), count: rows.length };
    } };
    return q;
  } };
}
describe('complete diagnostic inputs', () => {
  it('retrieves all 1205 rows even when the server cap is only 100', async () => {
    const rows = Array.from({ length: 1205 }, (_, i) => ({ id: `piece-${i}` }));
    const f = fixture(rows, 100);
    expect(await fetchCompleteAlertInput(f.build)).toEqual(rows);
    expect(f.ranges).toHaveLength(13);
    expect(f.ranges[1][0]).toBe(100);
  });
  it.each([
    [{data: [], count: 10}, 'faltam registros'],
    [{data: [], count: null}, 'confirmou o total'],
    [{data: [{id:'same'},{id:'same'}], count:2}, 'repetidos'],
    [{data: [], error: new Error('HTTP 500')}, 'HTTP 500'],
  ])('refuses incomplete input instead of closing alerts', async (response, message) => {
    const f = fixture([], 500, () => response);
    await expect(fetchCompleteAlertInput(f.build)).rejects.toThrow(message);
  });
  it('refuses a changing dataset', async () => {
    const f = fixture([], 500, offset => offset === 0 ? {data:[{id:'first'}],count:2} : {data:[{id:'second'}],count:3});
    await expect(fetchCompleteAlertInput(f.build)).rejects.toThrow('mudaram');
  });
});
