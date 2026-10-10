import { describe, expect, it, vi } from 'vitest';
import { fetchMesDiagnosticPieces } from './mesDiagnosticPieces';
const client = reply => ({ rpc: vi.fn(() => Promise.resolve(reply)) });
describe('complete diagnostic piece snapshot', () => {
  it('fetches 4,815 pieces once without repeated count/offset queries', async () => {
    const pieces = Array.from({ length: 4815 }, (_, i) => ({ id: `piece-${i}` }));
    const db = client({ data: { complete: true, count: pieces.length, pieces } });
    expect(await fetchMesDiagnosticPieces(db)).toEqual(pieces);
    expect(db.rpc).toHaveBeenCalledExactlyOnceWith('get_mes_diagnostic_pieces_v1', {});
  });
  it('accepts an explicitly complete empty sector', async () => {
    expect(await fetchMesDiagnosticPieces(client({ data: { complete: true, count: 0, pieces: [] } }))).toEqual([]);
  });
  it.each([
    { data: { complete: false, count: 0, pieces: [] } },
    { data: { complete: true, count: 1, pieces: [] } },
    { data: { complete: true, count: 20001, pieces: Array.from({ length: 20001 }, (_, i) => ({ id: i })) } },
    { data: { complete: true, count: 2, pieces: [{ id: 'one' }, { id: 'one' }] } },
    { data: { complete: true, count: 1, pieces: [{}] } },
    { error: new Error('statement timeout') },
  ])('rejects incomplete, excessive, duplicate or failed data', async reply => {
    await expect(fetchMesDiagnosticPieces(client(reply))).rejects.toThrow();
  });
});
