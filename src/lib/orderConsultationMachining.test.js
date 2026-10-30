import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchOrderConsultation } from './orderConsultationService';
const mocks=vi.hoisted(()=>({calls:[],piece:null,field:'machining_side_b'}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'sector'})}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{
  rpc:()=>({abortSignal:async()=>({data:true})}),
  from:table=>{const call={table,filter:null,filters:[],columns:''};mocks.calls.push(call);const q={
    select:value=>{call.columns=value;return q;},eq:(field,value)=>{if(field!=='is_active')call.filter={field,value};return q;},
    ilike:(field,value)=>{call.filter={field,value};return q;},or:expression=>{call.filters.push(expression);return q;},order:()=>q,limit:()=>q,
    abortSignal:async()=>({data:call.filters.some(filter=>filter.includes(`${mocks.field}.`))?[mocks.piece]:[],error:null}),
  };return q;},
}}));
beforeEach(()=>{mocks.calls=[];mocks.field='machining_side_b';mocks.piece={id:'00000000-0000-4000-8000-000000000001',is_active:true,status:'active',order_number:'00123',piece_name:'Lateral',traceability_code:'00000888',piece_code:'ITEM-N',machining_side_a:'BAS00270736A',machining_side_b:'BAS00270736B',machining_code:'BAS00270736A',route_steps:['cut'],completed_steps:[]};});
describe('busca da consulta pelos programas corretos',()=>{
  it('consulta ambos os lados e mostra seus programas sem usar Item N como usinagem',async()=>{
    const result=await searchOrderConsultation({mode:'barcode',text:'BAS00270736B'},'sector');
    expect(mocks.calls).toHaveLength(1);
    const expression=mocks.calls[0].filters.at(-1);
    for(const field of ['traceability_code','machining_side_a','machining_side_b','piece_code']) expect(expression).toContain(`${field}.`);
    expect(mocks.calls.every(c=>c.columns.includes('machining_side_a,machining_side_b'))).toBe(true);
    expect(result.options).toHaveLength(1);
    expect(result.options[0]).toMatchObject({code:'00000888'});
    expect(result.options[0].context).toContain('A: BAS00270736A · B: BAS00270736B');
    expect(result.options[0].context).not.toContain('Usinagem ITEM-N');
  });
  it('a busca por Item não inventa um programa quando P e Q estão vazios',async()=>{
    mocks.field='piece_code';mocks.piece.machining_side_a=null;mocks.piece.machining_side_b=null;mocks.piece.machining_code=null;
    const result=await searchOrderConsultation({mode:'barcode',text:'ITEM-N'},'sector');
    expect(result.options).toHaveLength(1);expect(result.options[0].context).not.toContain('Usinagem');
  });
});
