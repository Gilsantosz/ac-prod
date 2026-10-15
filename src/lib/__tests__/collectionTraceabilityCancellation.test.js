import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from, rpc } }));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn(), AUDIT_ACTIONS: {} }));
import { getPieceTraceability } from '../collectionService';
import { getActiveDowntime } from '../downtimeService';

function query(response) {
  const q = Object.fromEntries(['select','eq','or','order','limit','maybeSingle'].map(name => [name, vi.fn().mockReturnThis()]));
  q.abortSignal = vi.fn(signal => { q.signal = signal; return q; });
  q.then = (resolve, reject) => Promise.resolve(typeof response === 'function' ? response(q) : response).then(resolve, reject);
  return q;
}
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation(() => query({ data: null, error: { code: 'PGRST202' } }));
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());
describe('cancel obsolete station reads without inventing fallback data', () => {
  it('never compares an unresolved numeric barcode with UUID columns', async () => {
    const requests = [];
    from.mockImplementation(table => {
      const q = query({ data: table === 'production_stage_readings' ? [] : null, error: null });
      requests.push({ table, q });
      return q;
    });
    await getPieceTraceability('00001234', { automaticReadingsOnly: true });
    expect(rpc).not.toHaveBeenCalled();
    for (const { table, q } of requests) {
      for (const [filter] of q.or.mock.calls) {
        expect(filter).not.toMatch(/(?:^|,)(?:id|piece_id)\.eq\./);
      }
      if (table === 'production_pieces') {
        expect(q.eq).not.toHaveBeenCalledWith('id', expect.anything());
      }
    }
    expect(requests.some(({ table, q }) => table === 'production_pieces'
      && q.or.mock.calls.some(([filter]) => filter.includes('traceability_code.eq."00001234"')))).toBe(true);
  });
  it('does not start a trace query when the previous selection was already cancelled', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(getPieceTraceability('OLD', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(from).not.toHaveBeenCalled();
  });
  it('stops the trace chain before PCP, fallback or route queries when the initial read is cancelled', async () => {
    const controller = new AbortController();
    const first = query(() => { controller.abort(); return { data: null, error: { code: '20' } }; });
    from.mockReturnValue(first);
    await expect(getPieceTraceability('OLD', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(from).toHaveBeenCalledTimes(1); expect(first.abortSignal).toHaveBeenCalledWith(controller.signal);
  });
  it('retains the exact piece, reading and lot scopes when all four canonical reads succeed', async () => {
    const controller = new AbortController(), requests = [];
    const pieceId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    from.mockImplementation(table => {
      const result = table === 'production_pieces' ? { id: pieceId, piece_uid: 'CODE', lot_id: 'lot-one', status: 'approved' }
        : table === 'production_routes' ? [{ step_name: 'Furação' }] : table === 'production_stage_readings' ? [{ status: 'approved', step_name: 'drill' }] : null;
      const q = query({ data: result, error: null }); requests.push({ table, q }); return q;
    });
    const result = await getPieceTraceability(pieceId, { signal: controller.signal });
    expect(requests.map(row => row.table)).toEqual(['production_pieces','pcp_import_rows','production_stage_readings','production_routes']);
    expect(requests.every(row => row.q.signal === controller.signal)).toBe(true);
    expect(requests[0].q.eq).toHaveBeenCalledWith('id', pieceId);
    expect(requests[3].q.eq).toHaveBeenCalledWith('lot_id', 'lot-one');
    expect(result.piece.id).toBe(pieceId); expect(result.readings[0].step_name).toBe('drill'); expect(result.route[0].step_name).toBe('Furação');
  });
  it('does not report no active downtime when an obsolete machine read is cancelled', async () => {
    const controller = new AbortController(), q = query(() => { controller.abort(); return { data: null, error: { code: '20' } }; });
    from.mockReturnValue(q);
    await expect(getActiveDowntime({ machineId: 'old-machine', signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(q.eq).toHaveBeenCalledWith('machine_id','old-machine'); expect(q.abortSignal).toHaveBeenCalledWith(controller.signal);
  });
  it('resolves UUID to its canonical quoted barcode before retrieving physical PCP dimensions', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code = 'ABC,"quoted\\code';
    let pcpQuery;
    from.mockImplementation(table => {
      if (table === 'production_pieces') return query({ data: { id, traceability_code: code, piece_uid: 'UID', status: 'approved' } });
      if (table === 'pcp_import_rows') {
        pcpQuery = query({ data: { normalized_payload: { width: 450, height: 720, thickness: 18, material: 'MDF18', color: 'Branco', pieceName: 'Peça física' } } });
        return pcpQuery;
      }
      return query({ data: [] });
    });
    const result = await getPieceTraceability(id);
    expect(pcpQuery.or).toHaveBeenCalledWith('barcode_raw.eq.' + JSON.stringify(code) + ',barcode_normalized.eq.' + JSON.stringify(code));
    expect(result.piece).toMatchObject({ id, width: 450, height: 720, thickness: 18, material: 'MDF18', color: 'Branco' });
  });
  it('automatic updates retain every legacy alias predicate and readings while omitting unused enrichment', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', code = 'TC,"quoted\\code';
    const piece = { id, piece_uid: 'UID-LEGACY', traceability_code: code, piece_code: 'OLD-CODE', lot_id: 'lot-one', status: 'rejected' };
    const rpcQuery = query({ data: piece, error: null }); rpc.mockReturnValue(rpcQuery);
    const readings = [{ id: 'legacy', piece_id: null, tag_value: 'UID-LEGACY', status: 'approved' }, { id: 'current', piece_id: id, status: 'rejected' }];
    const timeline = query({ data: readings, error: null }); from.mockReturnValue(timeline);
    const controller = new AbortController();
    const result = await getPieceTraceability(id, { signal: controller.signal, automaticReadingsOnly: true });
    expect(rpc).toHaveBeenCalledWith('get_collection_piece_details_v1', { p_piece_id: id });
    expect(from.mock.calls.map(call => call[0])).toEqual(['production_stage_readings']);
    const filters = timeline.or.mock.calls[0][0];
    for (const column of ['tag_value', 'piece_code', 'raw_value']) {
      for (const alias of ['UID-LEGACY', code, 'OLD-CODE']) expect(filters).toContain(`${column}.eq.${JSON.stringify(alias)}`);
      expect(filters).toContain(`${column}.ilike.${JSON.stringify('%' + id + '%')}`);
    }
    expect(filters).toContain('traceability_code.eq.' + JSON.stringify(code));
    expect(filters).toContain('traceability_code.ilike.' + JSON.stringify('%' + id + '%'));
    expect(filters).toContain('piece_id.eq.' + JSON.stringify(id));
    expect(timeline.order).toHaveBeenCalledWith('created_at', { ascending: true });
    expect(rpcQuery.abortSignal).toHaveBeenCalledWith(controller.signal);
    expect(result.readings).toEqual(readings); expect(result.route).toEqual([]); expect(result.piece.status).toBe('rejected');
  });
  it('explicit details still load authorized parents, PCP dimensions and the lot route after the point identity', async () => {
    const id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    rpc.mockReturnValue(query({ data: { id, lot_id: 'lot-one', traceability_code: 'BAR', status: 'approved' }, error: null }));
    const requests = [];
    from.mockImplementation(table => {
      const data = table === 'production_lots' ? { id: 'lot-one', lot_code: 'LOT', production_orders: { order_number: 'ORDER', customer_name: 'CLIENT' } }
        : table === 'pcp_import_rows' ? { normalized_payload: { width: 450, height: 720, thickness: 18 } }
          : table === 'production_routes' ? [{ step_name: 'Furação' }] : [];
      const q = query({ data, error: null }); requests.push({ table, q }); return q;
    });
    const result = await getPieceTraceability(id);
    expect(requests.map(row => row.table)).toEqual(['production_lots', 'pcp_import_rows', 'production_stage_readings', 'production_routes']);
    expect(requests[0].q.eq).toHaveBeenCalledWith('id', 'lot-one');
    expect(result.piece).toMatchObject({ width: 450, height: 720, thickness: 18, lot_code: 'LOT', order_number: 'ORDER', customer_name: 'CLIENT' });
    expect(result.route).toEqual([{ step_name: 'Furação' }]);
  });
});
