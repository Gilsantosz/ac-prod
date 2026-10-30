import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadOrderConsultationSelection } from './orderConsultationService';

const mocks=vi.hoisted(()=>({workspace:null,tables:{},calls:[],allowed:true,afterRead:null}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.workspace}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{
  rpc:vi.fn(()=>({abortSignal:async()=>({data:mocks.allowed,error:null})})),
  from:table=>{
    const call={table,ids:[],head:false};mocks.calls.push(call);
    const query={
      select:(_columns,options={})=>{call.head=options.head===true;return query;},
      in:(_field,ids)=>{call.ids=ids;return query;},order:()=>query,limit:()=>query,
      abortSignal:async()=>{
        const rows=(mocks.tables[table]||[]).filter(row=>call.ids.includes(row.id));
        mocks.afterRead?.(call);
        return {data:call.head?null:rows,count:rows.length,error:null};
      },
    };return query;
  },
}}));
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const sector=id(900),lot=id(901),order=id(902),batch=id(903);
const piece=n=>({id:id(n),is_active:true,status:'active',lot_id:lot,
  piece_name:'Régua',traceability_code:String(n).padStart(10,'0'),piece_code:'ITEM',
  machining_side_a:'REG001A',machining_side_b:'REG001B',route_steps:['cut'],completed_steps:[],
  length:700,width:80,thickness:18,quantity:1});
beforeEach(()=>{
  mocks.workspace={id:sector,generation:1};mocks.calls=[];mocks.allowed=true;mocks.afterRead=null;
  mocks.tables={production_pieces:[piece(1),piece(2)],
    production_lots:[{id:lot,lot_code:'0015924',production_order_id:order,pcp_import_batch_id:batch}],
    production_orders:[{id:order,order_number:'00146390',customer_name:'Cliente QA'}],
    promob_import_batches:[{id:batch,general_lot_code:'0015924'}]};
});

describe('bounded saved label selection revalidation',()=>{
  it('loads 200 pieces in two batches with one set of parent reads and preserves selection order',async()=>{
    mocks.tables.production_pieces=Array.from({length:200},(_,i)=>piece(i+1));
    const ids=mocks.tables.production_pieces.map(row=>row.id).reverse();
    const result=await loadOrderConsultationSelection(ids,sector);
    expect(result.rows.map(row=>row.id)).toEqual(ids);
    expect(mocks.calls.filter(call=>call.table==='production_pieces'&&!call.head)).toHaveLength(2);
    for(const table of ['production_lots','production_orders','promob_import_batches']) {
      expect(mocks.calls.filter(call=>call.table===table&&!call.head)).toHaveLength(1);
    }
    // The existing bounded primary-key reads need no extra HEAD/count requests:
    // two piece chunks plus one read each for lots, orders and batches.
    expect(mocks.calls).toHaveLength(5);
    expect(result.rows[0]).toMatchObject({order_number:'00146390',general_lot_code:'0015924',customer_name:'Cliente QA',machining_code:'REG001A',machining_side_b:'REG001B'});
  });
  it('rejects missing or inactive pieces and never generates a partial selection',async()=>{
    await expect(loadOrderConsultationSelection([id(1),id(3)],sector)).rejects.toThrow('não está mais disponível');
    mocks.tables.production_pieces[1].is_active=false;
    await expect(loadOrderConsultationSelection([id(1),id(2)],sector)).rejects.toThrow('não está mais disponível');
  });
  it('keeps replacement labels in their existing audited workflow',async()=>{
    mocks.tables.production_pieces[1].is_replacement=true;
    await expect(loadOrderConsultationSelection([id(2)],sector)).rejects.toThrow('original');
    expect(mocks.calls.every(call=>call.table==='production_pieces')).toBe(true);
  });
  it('keeps completed original pieces eligible for historical reprinting',async()=>{
    mocks.tables.production_pieces[0].status='completed';
    mocks.tables.production_pieces[0].completed_steps=['cut'];
    expect((await loadOrderConsultationSelection([id(1)],sector)).rows[0].progress.state).toBe('completed');
  });
  it('rejects invalid, duplicated or oversized selections before querying',async()=>{
    for(const ids of [[],['not-a-uuid'],[id(1),id(1)],Array.from({length:201},(_,i)=>id(i+1))]) {
      await expect(loadOrderConsultationSelection(ids,sector)).rejects.toThrow('1 a 200');
    }
    expect(mocks.calls).toHaveLength(0);
  });
  it('denies permission and stale sector before reading piece data',async()=>{
    mocks.allowed=false;
    await expect(loadOrderConsultationSelection([id(1)],sector)).rejects.toThrow('não autorizado');
    mocks.allowed=true;
    await expect(loadOrderConsultationSelection([id(1)],id(999))).rejects.toThrow('setor mudou');
    expect(mocks.calls).toHaveLength(0);
  });
  it('discards the result if the same sector was reselected while data was loading',async()=>{
    mocks.afterRead=()=>{mocks.workspace={id:sector,generation:2};};
    await expect(loadOrderConsultationSelection([id(1)],sector)).rejects.toThrow('setor mudou');
  });
  it('cancels without reading a selection when its signal is already aborted',async()=>{
    const controller=new AbortController();controller.abort();
    await expect(loadOrderConsultationSelection([id(1)],sector,controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(mocks.calls).toHaveLength(0);
  });
});
