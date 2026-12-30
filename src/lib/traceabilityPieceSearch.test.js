import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ scope: { id:'LSM', generation:1 }, calls:[], tables:{}, error:null, beforeRead:null }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext:() => mocks.scope, workspaceError:() => new Error('Setor alterado') }));
vi.mock('@/lib/supabaseClient', () => ({ supabase:{ from:table => {
  const call={table,filters:[]};mocks.calls.push(call);let offset=0,end=Infinity,limit=Infinity;
  const q={select:columns=>{call.columns=columns;return q;},eq:(field,value)=>{call.filters.push(['eq',field,value]);return q;},
    ilike:(field,value)=>{call.filters.push(['ilike',field,value]);return q;},in:(field,value)=>{call.filters.push(['in',field,value]);return q;},
    gt:(field,value)=>{call.filters.push(['gt',field,value]);return q;},or:()=>q,order:()=>q,
    limit:value=>{limit=value;return q;},range:(from,to)=>{offset=from;end=to+1;return q;},abortSignal:async()=>{
      mocks.beforeRead?.();
      let rows=(mocks.tables[table === 'active_traceability_pieces' ? 'production_pieces' : table]||[]).filter(row=>call.filters.every(([op,field,value])=>op==='eq'?row[field]===value:op==='in'?value.includes(row[field]):op==='gt'?row[field]>value:String(row[field]||'').toLowerCase()===value.replace(/\\([\\%_])/g,'$1').toLowerCase()));
      rows=[...rows].sort((a,b)=>a.id.localeCompare(b.id));
      return {data:rows.slice(offset,Math.min(end,offset+limit)),count:rows.length,error:mocks.error};
    }};return q;
} } }));
import { searchTraceabilityPieces } from './traceabilityPieceSearch';
const piece=(id,patch={})=>({id,is_active:true,piece_uid:`uid-${id}`,traceability_code:`000${id}`,piece_name:`Peça ${id}`,piece_code:'ITEM-N',machining_side_a:'PROG_A',machining_side_b:'PROG_B',lot_id:'lot-1',production_order_id:'order-1',pcp_import_batch_id:'batch-1',status:'in_progress',route_steps:['cut','edge','packaging'],completed_steps:['cut'],...patch});
beforeEach(()=>{
  mocks.scope={id:'LSM',generation:1};mocks.calls=[];mocks.error=null;mocks.beforeRead=null;
  mocks.tables={production_pieces:[piece('01'),piece('02',{lot_id:'lot-2',production_order_id:'order-2',pcp_import_batch_id:'batch-2'})],
    production_lots:[{id:'lot-1',lot_code:'pedido1'},{id:'lot-2',lot_code:'pedido2'}],production_orders:[{id:'order-1',order_number:'00123',customer_name:'Cliente um'},{id:'order-2',order_number:'00456',customer_name:'Cliente dois'}],
    promob_import_batches:[{id:'batch-1',general_lot_code:'15921'},{id:'batch-2',general_lot_code:'15924'}],
    production_stage_readings:[{id:'read-1',piece_id:'01',step_name:'edge',status:'approved',cell_name:'Bordo'},{id:'read-other',piece_id:'02',step_name:'packaging',status:'approved'}]};
});
describe('rastreamento de peças pesquisadas no Kanban',()=>{
  it('mantém zeros e retorna somente o código físico exato, sem expandir para peças do mesmo pedido',async()=>{
    const result=await searchTraceabilityPieces({text:'00001',mode:'traceability'});
    expect(result.pieces.map(row=>row.id)).toEqual(['01']);
    expect(result.pieces[0]).toMatchObject({general_lot_code:'15921',order_number:'00123',customer_name:'Cliente um'});
    expect(result.pieces[0].route_progress.map(row=>[row.step_name,row.collected])).toEqual([['cut',1],['edge',1],['packaging',0]]);
    expect(result.pieces[0].readings.map(row=>row.id)).toEqual(['read-1']);
    expect(mocks.calls.filter(call=>call.table==='production_stage_readings')[0].filters).toContainEqual(['in','piece_id',['01']]);
    expect((await searchTraceabilityPieces({text:'0000',mode:'traceability'})).pieces).toEqual([]);
  });
  it('a etiqueta de 8 dígitos encontra a peça original e a refeita, sem trazer outra peça',async()=>{
    mocks.tables.production_pieces=[piece('01',{traceability_code:'06090001'}),piece('02',{traceability_code:'06090001-AT1'}),piece('03',{traceability_code:'06090011'}),piece('04',{traceability_code:'06090001-CP12'}),piece('05',{traceability_code:'06090011-AT1'})];
    expect((await searchTraceabilityPieces({text:'06090001',mode:'traceability'})).pieces.map(row=>row.id)).toEqual(['01','02','04']);
    expect((await searchTraceabilityPieces({text:'06090001-AT1',mode:'traceability'})).pieces.map(row=>row.id)).toEqual(['02']);
  });
  it('procura ambos os lados por igualdade e preserva peças diferentes que usam o mesmo programa',async()=>{
    const result=await searchTraceabilityPieces({text:'prog_b',mode:'machining'});
    expect(result.pieces.map(row=>row.id)).toEqual(['01','02']);
    expect(result.pieces.map(row=>row.order_number)).toEqual(['00123','00456']);
    expect(mocks.calls.filter(call=>call.table==='active_traceability_pieces').map(call=>call.filters.find(([op])=>op==='ilike')[1])).toEqual(['machining_side_a','machining_side_b']);
    expect((await searchTraceabilityPieces({text:'PROG',mode:'machining'})).pieces).toEqual([]);
    expect((await searchTraceabilityPieces({text:'ITEM-N',mode:'machining'})).pieces).toEqual([]);
    mocks.tables.production_pieces[0].machining_code='LEGACY-PROGRAM';
    mocks.tables.production_pieces[0].machining_side_a=null;mocks.tables.production_pieces[0].machining_side_b=null;
    expect((await searchTraceabilityPieces({text:'LEGACY-PROGRAM',mode:'machining'})).pieces[0]).toMatchObject({id:'01',matched_by:'machining_code'});
    expect((await searchTraceabilityPieces({text:'ITEM-N',mode:'piece'})).pieces.every(row=>row.matched_by==='piece_code')).toBe(true);
  });
  it('restringe o programa por lote e pedido sem usar nome, medidas ou outros produtos como identidade',async()=>{
    const result=await searchTraceabilityPieces({text:'PROG_A',mode:'piece',lotCode:'15921',orderCode:'00123'});
    expect(result.pieces.map(row=>row.id)).toEqual(['01']);
    expect(result.pieces[0].readings).toHaveLength(1);
  });
  it('prioriza a identidade física sobre programa homônimo e escapa caracteres de busca',async()=>{
    mocks.tables.production_pieces[1].machining_side_a='00001';
    expect((await searchTraceabilityPieces({text:'00001'})).pieces.map(row=>row.id)).toEqual(['01']);
    mocks.tables.production_pieces[0].machining_side_a='PROG_%';
    expect((await searchTraceabilityPieces({text:'PROG_%',mode:'machining'})).pieces.map(row=>row.id)).toEqual(['01']);
    expect(mocks.calls.some(call=>call.filters.some(([op,field,value])=>op==='ilike'&&field==='machining_side_a'&&value==='PROG\\_\\%'))).toBe(true);
  });
  it('inclui conclusões persistidas por CSV sem fabricar leituras de coleta',async()=>{
    mocks.tables.production_pieces[0].completed_steps=['cut','edge','packaging'];
    mocks.tables.production_stage_readings=[];
    const {pieces}=await searchTraceabilityPieces({text:'00001'});
    expect(pieces[0].route_progress.every(step=>step.pending===0)).toBe(true);
    expect(pieces[0].readings).toEqual([]);
  });
  it('pagina programas repetidos, sem duplicar a peça que corresponde nos dois lados',async()=>{
    mocks.tables.production_pieces=Array.from({length:32},(_,index)=>piece(String(index).padStart(3,'0'),{machining_side_b:'PROG_A'}));
    const first=await searchTraceabilityPieces({text:'PROG_A',mode:'machining'});
    expect(first.pieces).toHaveLength(30);expect(first.has_more).toBe(true);
    const next=await searchTraceabilityPieces({text:'PROG_A',mode:'machining',after:first.next_after});
    expect(next.pieces.map(row=>row.id)).toEqual(['030','031']);expect(next.has_more).toBe(false);
  });
  it('não transforma erro de autorização em ausência de produto',async()=>{
    mocks.error=new Error('Acesso negado');
    await expect(searchTraceabilityPieces({text:'00001'})).rejects.toThrow('Acesso negado');
  });
  it('descarta resposta após mudança de setor e respeita cancelamento',async()=>{
    mocks.beforeRead=()=>{mocks.scope={id:'CS',generation:2};};
    await expect(searchTraceabilityPieces({text:'00001'})).rejects.toThrow('Setor alterado');
    const controller=new AbortController();controller.abort();mocks.calls=[];
    await expect(searchTraceabilityPieces({text:'00001'},controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(mocks.calls).toEqual([]);
  });
});
