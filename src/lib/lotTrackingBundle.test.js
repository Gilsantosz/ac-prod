import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: { rpc } }));
import { fetchGeneralLotTracking } from './lotTrackingService';

describe('lot detail request', () => {
  beforeEach(() => { rpc.mockReset(); });
  it('loads independent authorized forecasts and metrics in parallel', async () => {
    rpc.mockResolvedValueOnce({ error: null, data: { general_lots: [{ batch_id: 'batch-1', general_lot_code: '15587', client_lots: [{lot_id:'lot-1',lot_code:'143352'}] }] } }).mockResolvedValueOnce({ error: null, data: {
      route_progress: { batch_id:'batch-1',batch_stages:[{stage_code:'cut',required_pieces:10,completed_pieces:4}],
        lot_stages:{'lot-1':[{stage_code:'cut',required_pieces:10,completed_pieces:4}]} },
      completion_metrics: {batch_summary:{total_operations:10,completed_operations:4,replacement_pending_pieces:1},
        lot_summaries:{'lot-1':{total_operations:10,completed_operations:4,replacement_pending_pieces:1}}},
    }});
    const result=await fetchGeneralLotTracking({batchId:'batch-1',limit:1});
    expect(rpc.mock.calls).toEqual([['get_general_lot_tracking_base',{p_batch_id:'batch-1',p_limit:1}],['get_lot_route_metrics_bundle_v1',{p_batch_id:'batch-1'}]]);
    expect(result.general_lots[0]).toMatchObject({general_lot_code:'15587',completed_operations:4,replacement_pending_pieces:1});
    expect(result.general_lots[0].client_lots[0]).toMatchObject({lot_code:'143352',completed_operations:4,replacement_pending_pieces:1});
  });
  it('keeps the overview as one lightweight request', async () => {
    rpc.mockResolvedValue({data:{general_lots:[]},error:null});
    await fetchGeneralLotTracking({limit:50});
    expect(rpc).toHaveBeenCalledExactlyOnceWith('get_general_lot_tracking',{p_batch_id:null,p_limit:50});
  });
  it('supports a missing migration without masking access failures', async () => {
    rpc.mockResolvedValueOnce({error:{code:'PGRST202'}}).mockResolvedValue({data:null,error:null});
    await fetchGeneralLotTracking({batchId:'batch-1'});
    expect(rpc.mock.calls.map(([name])=>name)).toEqual(['get_general_lot_tracking_base','get_lot_route_metrics_bundle_v1',
      'get_general_lot_tracking','get_lot_route_stage_progress','get_lot_route_completion_metrics']);
    rpc.mockReset().mockResolvedValue({error:{code:'42501',message:'denied'}});
    await expect(fetchGeneralLotTracking({batchId:'batch-1'})).rejects.toMatchObject({code:'42501'});
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('starts both reads before either finishes', async () => {
    let finishBase, finishMetrics;
    rpc.mockImplementation(name => new Promise(resolve => {
      if (name === 'get_general_lot_tracking_base') finishBase = resolve; else finishMetrics = resolve;
    }));
    const pending = fetchGeneralLotTracking({batchId:'batch-1'});
    expect(rpc).toHaveBeenCalledTimes(2);
    finishMetrics({data:{route_progress:null,completion_metrics:null}});
    finishBase({data:{general_lots:[]}});
    await pending;
  });
  it('passes cancellation to both endpoints', async () => {
    const controller = new AbortController();
    const signal = controller.signal;
    const abortSignal = vi.fn().mockResolvedValue({error:{code:'ABORTED'}});
    rpc.mockReturnValue({abortSignal});
    await expect(fetchGeneralLotTracking({batchId:'batch-1',signal})).rejects.toMatchObject({code:'ABORTED'});
    expect(abortSignal).toHaveBeenCalledTimes(2);
    expect(abortSignal.mock.calls.every(([child]) => child instanceof AbortSignal)).toBe(true);
  });
  it('propagates a timeout without retrying the expensive combined endpoint', async () => {
    rpc.mockResolvedValue({error:{code:'57014'}});
    await expect(fetchGeneralLotTracking({batchId:'batch-1'})).rejects.toMatchObject({code:'57014'});
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('never masks a denial from one endpoint with a missing-endpoint fallback from the other', async () => {
    rpc.mockResolvedValueOnce({error:{code:'PGRST202'}}).mockResolvedValueOnce({error:{code:'42501'}});
    await expect(fetchGeneralLotTracking({batchId:'batch-1'})).rejects.toMatchObject({code:'42501'});
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it('ends a stalled network request instead of leaving the spinner indefinitely', async () => {
    vi.useFakeTimers();
    try {
      rpc.mockImplementation(() => ({abortSignal: signal => new Promise(resolve => {
        signal.addEventListener('abort', () => resolve({error:{code:'ABORTED'}}), {once:true});
      })}));
      const pending = fetchGeneralLotTracking({batchId:'batch-1',signal:new AbortController().signal});
      const check = expect(pending).rejects.toMatchObject({code:'TRACKING_TIMEOUT'});
      await vi.advanceTimersByTimeAsync(15_000);
      await check;
    } finally { vi.useRealTimers(); }
  });
  it('rejects an incomplete successful response instead of displaying false empty progress', async () => {
    rpc.mockResolvedValue({data:{tracking:{}},error:null});
    await expect(fetchGeneralLotTracking({batchId:'batch-1'})).rejects.toThrow('Resposta incompleta');
    expect(rpc).toHaveBeenCalledTimes(2);
  });
});
