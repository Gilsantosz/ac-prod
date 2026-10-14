import { beforeEach, describe, expect, it, vi } from 'vitest';
const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { from } }));
vi.mock('@/lib/auditLog', () => ({ auditLog: vi.fn(), AUDIT_ACTIONS: {} }));
import { getPieceTraceability } from '../collectionService';
import { getActiveDowntime } from '../downtimeService';

function query(response) {
  const q = Object.fromEntries(['select','eq','or','order','limit','maybeSingle'].map(name => [name, vi.fn().mockReturnThis()]));
  q.abortSignal = vi.fn(signal => { q.signal = signal; return q; });
  q.then = (resolve, reject) => Promise.resolve(typeof response === 'function' ? response(q) : response).then(resolve, reject);
  return q;
}
beforeEach(() => vi.clearAllMocks());
describe('cancel obsolete station reads without inventing fallback data', () => {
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
});
