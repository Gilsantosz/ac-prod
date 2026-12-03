import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ scope: null, data: null, error: null, calls: [], pending: null, signal: null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => mocks.scope, workspaceError: () => Object.assign(new Error('O setor mudou.'), { code: 'SECTOR_CONTEXT_CHANGED' }) }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: (name, args) => {
  mocks.calls.push({ name, args });
  return { abortSignal: async signal => { mocks.signal = signal; if (mocks.pending) await mocks.pending; return { data: mocks.data, error: mocks.error }; } };
} } }));
import { listMobilePieceFilterOptions, searchMobilePieces } from './mobilePieceSearchService';
const sector = '00000000-0000-4000-8000-000000000900';
const pieceId = '00000000-0000-4000-8000-000000001000';
const row = patch => ({ id: pieceId, piece_uid: 'UID-001000', traceability_code: '00001000', piece_name: 'Porta',
  lot_id: null, production_order_id: null, pcp_import_batch_id: null, route_steps: ['cut', null], completed_steps: ['cut'], matched_fields: ['traceability_code'], ...patch });
const payload = patch => ({ sector_id: sector, rows: [row()], has_more: false, match_kind: 'exact_identifier', exact_piece_id: pieceId, ...patch });
const args = patch => ({ query: '00001000', filters: {}, sectorId: sector, ...patch });
beforeEach(() => {
  mocks.scope = { id: sector, accountId: 'account-A', generation: 1 };
  mocks.data = payload(); mocks.error = null; mocks.calls = []; mocks.pending = null; mocks.signal = null;
});
describe('mobile piece search service', () => {
  it('accepts a legible environment reference without requiring a barcode', async () => {
    mocks.data = payload({ match_kind: 'candidates', exact_piece_id: null, rows: [row({ environment: 'SALA SINTÉTICA' })] });
    const result = await searchMobilePieces(args({ query: '', filters: { environment: 'sala sintetica' } }));
    expect(mocks.calls[0].args.p_filters).toEqual({ environment: 'sala sintetica' });
    expect(result.rows[0].environment).toBe('SALA SINTÉTICA');
  });
  it('sends normalized compound measurements and abbreviated description in one bounded authorized request', async () => {
    mocks.data = payload({ match_kind: 'candidates', exact_piece_id: null });
    await searchMobilePieces(args({ query: '', filters: { measure_search: '500x150.75x150,75mm', name: 'pra inf dir' } }));
    expect(mocks.calls).toEqual([{ name: 'search_mobile_pieces_v1', args: { p_query: '', p_filters: { measure_search: '500x150.75x150.75mm', name: 'pra inf dir' }, p_limit: 20, p_offset: 0 } }]);
    await expect(searchMobilePieces(args({ query: '', filters: { measure_search: '500xx150' } }))).rejects.toThrow();
    expect(mocks.calls).toHaveLength(1);
  });
  it('uses exactly one bounded RPC with current scope and no table/full-history fetch', async () => {
    const result = await searchMobilePieces(args());
    expect(mocks.calls).toEqual([{ name: 'search_mobile_pieces_v1', args: { p_query: '00001000', p_filters: {}, p_limit: 20, p_offset: 0 } }]);
    expect(result).toMatchObject({ sector_id: sector, sector_generation: 1, exact_piece_id: pieceId });
    expect(result.rows[0].route_steps).toEqual(['cut', null]);
  });
  it('preserves leading zeros, literal wildcard characters and the server identity decision', async () => {
    mocks.data = payload({ rows: [row({ traceability_code: '000_%/001' })] });
    expect((await searchMobilePieces(args({ query: '000_%/001' }))).match_kind).toBe('exact_identifier');
    expect(mocks.calls[0].args.p_query).toBe('000_%/001');
  });
  it('normalizes typed measures and omits empty optional filters', async () => {
    mocks.data = payload({ match_kind: 'candidates', exact_piece_id: null });
    await searchMobilePieces(args({ query: '', filters: { traceability: ' 00001000 ', width: '500,50', color: '', name: null }, offset: 20, limit: 30 }));
    expect(mocks.calls[0].args).toEqual({ p_query: '', p_filters: { traceability: '00001000', width: 500.5 }, p_limit: 30, p_offset: 20 });
  });
  it('never promotes unique names or program matches to exact physical identities', async () => {
    mocks.data = payload({ match_kind: 'candidates', exact_piece_id: null, rows: [row({ matched_fields: ['machining_side_a'] })] });
    expect((await searchMobilePieces(args({ query: 'PROGRAMA' }))).exact_piece_id).toBeNull();
  });
  it('accepts strong explicit filter evidence only when registered text agrees', async () => {
    expect((await searchMobilePieces(args({ query: '', filters: { traceability: '00001000' } }))).exact_piece_id).toBe(pieceId);
    await expect(searchMobilePieces(args({ query: '00001001' }))).rejects.toThrow('identificação exata');
  });
  it('fails closed on invented exact IDs, program-only evidence or ambiguous DTOs', async () => {
    for (const data of [payload({ exact_piece_id: '00000000-0000-4000-8000-000000009999' }),
      payload({ rows: [row({ matched_fields: ['piece_code'] })] }), payload({ match_kind: 'candidates' })]) {
      mocks.data = data;
      await expect(searchMobilePieces(args())).rejects.toThrow();
    }
  });
  it('rejects broad, malformed and out-of-range inputs before requesting', async () => {
    for (const patch of [{ query: '' }, { query: 'ab' }, { query: 'x'.repeat(121) }, { offset: 301 }, { limit: 31 }, { filters: { unsupported: 'x' } },
      { filters: { width: '1e9' } }, { filters: { width: -1 } }, { filters: { color: {} } }, { filters: [] }, { query: 'abc\nxyz' }]) {
      await expect(searchMobilePieces(args(patch))).rejects.toThrow();
    }
    expect(mocks.calls).toEqual([]);
  });
  it('rejects malformed, excessive, duplicate, foreign-sector or incomplete response rows', async () => {
    for (const data of [payload({ rows: [row(), row()] }), payload({ rows: Array(21).fill(row()) }), payload({ sector_id: 'wrong' }),
      payload({ rows: [row({ id: 'not-uuid' })] }), payload({ rows: [row({ lot_id: 'not-uuid' })] }), payload({ rows: [row({ completed_steps: {} })] }),
      payload({ rows: [row({ matched_fields: ['guess'] })] }), payload({ has_more: 1 }), payload({ rows: null })]) {
      mocks.data = data;
      await expect(searchMobilePieces(args())).rejects.toThrow();
    }
  });
  it('honors abort before/during the response barrier and forwards the signal', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(searchMobilePieces(args(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.calls).toEqual([]);
    const active = new AbortController(); let finish;
    mocks.pending = new Promise(resolve => { finish = resolve; });
    const request = searchMobilePieces(args(), active.signal); active.abort(); finish();
    await expect(request).rejects.toMatchObject({ name: 'AbortError' });
    expect(mocks.signal).toBe(active.signal);
  });
  it('discards a response after account, sector or generation changes', async () => {
    for (const patch of [{ accountId: 'account-B' }, { id: 'sector-B' }, { generation: 2 }]) {
      mocks.scope = { id: sector, accountId: 'account-A', generation: 1 }; let finish;
      mocks.pending = new Promise(resolve => { finish = resolve; });
      const request = searchMobilePieces(args()); mocks.scope = { ...mocks.scope, ...patch }; finish();
      await expect(request).rejects.toMatchObject({ code: 'SECTOR_CONTEXT_CHANGED' });
    }
  });
  it('does not retry or convert permission/server failures into no results', async () => {
    mocks.error = Object.assign(new Error('permission denied'), { code: '42501' });
    await expect(searchMobilePieces(args())).rejects.toMatchObject({ code: '42501' });
    expect(mocks.calls).toHaveLength(1);
  });
});


describe('mobile piece optional filter options', () => {
  const options = patch => ({ sector_id: sector, kind: 'lot', requires_lot: false, has_more: false, options: [{ value: '16097', context: 'lote.csv' }], ...patch });
  it('lists existing lots with one bounded read', async () => {
    mocks.data = options();
    const result = await listMobilePieceFilterOptions({ kind: 'lot', sectorId: sector });
    expect(mocks.calls).toEqual([{ name: 'list_mobile_piece_filter_options_v1', args: { p_kind: 'lot', p_lot: null, p_order: null, p_limit: 60 } }]);
    expect(result.options).toEqual([{ value: '16097', context: 'lote.csv' }]);
  });
  it('does not call the server for orders or colors before a lot is chosen', async () => {
    const result = await listMobilePieceFilterOptions({ kind: 'order', sectorId: sector });
    expect(result).toMatchObject({ requires_lot: true, options: [] });
    expect(mocks.calls).toHaveLength(0);
  });
  it('sends the order only when listing colors', async () => {
    mocks.data = options({ kind: 'color', options: [{ value: 'BRANCO', context: null }] });
    await listMobilePieceFilterOptions({ kind: 'color', lot: ' 16097 ', order: '123', sectorId: sector });
    expect(mocks.calls[0].args).toMatchObject({ p_kind: 'color', p_lot: '16097', p_order: '123' });
    mocks.data = options({ kind: 'order' });
    await listMobilePieceFilterOptions({ kind: 'order', lot: '16097', order: '123', sectorId: sector });
    expect(mocks.calls[1].args.p_order).toBeNull();
  });
  it('rejects answers from another sector or kind and invalid input', async () => {
    mocks.data = options({ sector_id: '00000000-0000-4000-8000-000000000999' });
    await expect(listMobilePieceFilterOptions({ kind: 'lot', sectorId: sector })).rejects.toThrow();
    mocks.data = options({ kind: 'order' });
    await expect(listMobilePieceFilterOptions({ kind: 'lot', sectorId: sector })).rejects.toThrow();
    await expect(listMobilePieceFilterOptions({ kind: 'name', sectorId: sector })).rejects.toThrow();
  });
});
