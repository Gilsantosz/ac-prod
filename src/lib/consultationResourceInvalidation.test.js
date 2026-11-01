import { describe,it,expect,vi } from 'vitest';
import { QueryClient,QueryObserver } from '@tanstack/react-query';
import { createCollectionQueryInvalidator } from '@/hooks/collectionQueryInvalidation';
import { shouldInvalidateConsultationRevision,createConsultationRevisionInvalidator } from './consultationResourceInvalidation.mjs';

const scope={id:'sector-a',accountId:'account-a',generation:1};
const query=(kind='general_lot',id='batch-a',sectorId='sector-a',active=true)=>({queryKey:['order-consultation-revision',sectorId,kind,id],meta:{consultationRevision:{kind,id,sectorId}},isActive:()=>active});

describe('consultation resource revision invalidation',()=>{
  it('refreshes only the small revision query of an active resource in the current sector',()=>{
    const event={table:'production_pieces',new:{pcp_import_batch_id:'batch-a'}};
    expect(shouldInvalidateConsultationRevision(query(),event,scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query('general_lot','batch-b'),event,scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision(query('general_lot','batch-a','sector-b'),event,scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision(query('general_lot','batch-a','sector-a',false),event,scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision({...query(),queryKey:['order-consultation-summary']},event,scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision({...query(),queryKey:['order-consultation']},event,scope)).toBe(false);
  });
  it('matches old/new references, direct parent IDs and missing broadcast references safely',()=>{
    expect(shouldInvalidateConsultationRevision(query(),{table:'production_pieces',new:{pcp_import_batch_id:'batch-b'},old:{pcp_import_batch_id:'batch-a'}},scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query(),{table:'production_pieces',new:{pcp_import_batch_id:'batch-b'},old:{id:'piece-with-unknown-old-batch'}},scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query(),{table:'promob_import_batches',new:{id:'batch-b'}},scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision(query('lot','lot-a'),{table:'production_lots',old:{id:'lot-a'}},scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query('order','order-a'),{table:'production_pieces',new:{production_order_id:'order-b'}},scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision(query(),{table:'production_orders',new:{id:'order-b'}},scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query(),{table:'replacement_orders'},scope)).toBe(true);
    expect(shouldInvalidateConsultationRevision(query(),{table:'production_daily_goals'},scope)).toBe(false);
    expect(shouldInvalidateConsultationRevision(query(),{table:'production_pieces',new:{sector_id:'sector-b'}},scope)).toBe(false);
  });
  it('keeps event coalescence keys bounded by active queries and rejects late sector/account callbacks',()=>{
    let current=scope;const enqueue=vi.fn();const queries=[query(),query('general_lot','batch-b')];
    const invalidate=createConsultationRevisionInvalidator({queryClient:{getQueryCache:()=>({getAll:()=>queries})},getScope:()=>current,enqueue});
    for(let n=0;n<100;n++)invalidate({table:'production_pieces',new:{pcp_import_batch_id:'batch-a',id:`piece-${n}`}});
    expect(new Set(enqueue.mock.calls.map(args=>args[2])).size).toBe(1);
    const filter=enqueue.mock.calls[0][1];expect(filter.predicate(queries[0])).toBe(true);
    current={...scope,generation:2};expect(filter.predicate(queries[0])).toBe(false);
    current={...scope,accountId:'another-account'};expect(filter.predicate(queries[0])).toBe(false);
  });
  it('retains the last event through continuous bursts, refresh budget and an in-flight GET',async()=>{
    vi.useFakeTimers();
    const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});
    let resolveRead;const read=vi.fn(()=>read.mock.calls.length===2?new Promise(resolve=>{resolveRead=resolve;}):Promise.resolve({revision:read.mock.calls.length}));
    const observer=new QueryObserver(client,{queryKey:['order-consultation-revision','sector-a','general_lot','batch-a'],queryFn:read,staleTime:Infinity,
      meta:{consultationRevision:{kind:'general_lot',id:'batch-a',sectorId:'sector-a'},minRefreshIntervalMs:4100}});
    const invalidator=createCollectionQueryInvalidator(client);
    const invalidate=createConsultationRevisionInvalidator({queryClient:client,getScope:()=>scope,enqueue:(_client,filter,key)=>invalidator.enqueue(filter,key)});
    const unsubscribe=observer.subscribe(()=>{});
    try{
      await vi.advanceTimersByTimeAsync(0);expect(read).toHaveBeenCalledTimes(1);
      for(let n=0;n<6;n++){invalidate({table:'production_pieces'});await vi.advanceTimersByTimeAsync(750);}
      expect(read).toHaveBeenCalledTimes(2);
      invalidate({table:'production_pieces'});await vi.advanceTimersByTimeAsync(750);expect(read).toHaveBeenCalledTimes(2);
      resolveRead({revision:2});await vi.advanceTimersByTimeAsync(4500);expect(read).toHaveBeenCalledTimes(3);
    }finally{invalidator.stop();unsubscribe();client.clear();vi.useRealTimers();}
  });
});
