import { describe, it, expect, vi } from 'vitest';
import { fetchLatestMesReadings } from './mesLatestReadings';
const client = (reply) => ({ rpc: vi.fn((_name, args) => Promise.resolve(reply(args))) });
describe('complete latest MES readings', () => {
  it('does not query an empty input', async () => {
    const db = client(() => ({}));
    expect(Object.keys(await fetchLatestMesReadings(db, []))).toEqual([]);
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it('deduplicates and bounds the POST body while avoiding per-piece histories', async () => {
    const ids = Array.from({length:4817}, (_,i)=>`piece-${i}`);
    const db = client(({p_piece_ids})=>({data:{complete:true,requestedCount:p_piece_ids.length,readings:p_piece_ids.map(id=>({id:`reading-${id}`,piece_id:id}))}}));
    expect(Object.keys(await fetchLatestMesReadings(db,[...ids,ids[0],null]))).toHaveLength(4817);
    expect(db.rpc).toHaveBeenCalledTimes(5);
    expect(db.rpc.mock.calls.every(([name,args])=>name==='get_mes_diagnostic_readings_v1'&&args.p_piece_ids.length<=1000)).toBe(true);
  });
  it('allows a piece without a reading in a confirmed complete response', async () => {
    const db=client(()=>({data:{complete:true,requestedCount:2,readings:[{id:'newest',piece_id:'one'}]}}));
    expect(await fetchLatestMesReadings(db,['one','unread'])).toEqual({one:{id:'newest',piece_id:'one'}});
  });
  it.each([
    {data:{complete:false,requestedCount:1,readings:[]}},
    {data:{complete:true,requestedCount:0,readings:[]}},
    {data:{complete:true,requestedCount:1,readings:[{id:'foreign',piece_id:'other'}]}},
    {data:{complete:true,requestedCount:1,readings:[{id:'a',piece_id:'one'},{id:'b',piece_id:'one'}]}},
    {error:new Error('Offline')},
  ])('rejects incomplete/foreign/duplicate/failed data before reconciliation',async reply=>{
    await expect(fetchLatestMesReadings(client(()=>reply),['one'])).rejects.toThrow();
  });
});
