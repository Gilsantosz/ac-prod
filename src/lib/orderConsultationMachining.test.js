import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchOrderConsultation } from './orderConsultationService';
const mocks=vi.hoisted(()=>({calls:[],piece:null}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'sector'})}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{
  rpc:()=>({abortSignal:async()=>({data:true})}),
  from:table=>{const call={table,filters:[],columns:'',active:null};mocks.calls.push(call);const q={
    select:value=>{call.columns=value;return q;},eq:(field,value)=>{if(field==='is_active')call.active=value;return q;},
    or:value=>{call.filters.push(value);return q;},order:()=>q,limit:()=>q,
    abortSignal:async()=>{
      const matches=call.filters.at(-1)?.split(',').some(filter=>{
        const match=/^(\w+)\.(eq|ilike)\."([^"]*)"$/.exec(filter);
        if(!match)return false;
        const [,field,operator,value]=match;
        return operator==='ilike'?String(mocks.piece[field]||'').toLowerCase()===value.toLowerCase():mocks.piece[field]===value;
      });
      return {data:call.active===true&&matches?[mocks.piece]:[],error:null};
    },
  };return q;},
}}));
beforeEach(()=>{mocks.calls=[];mocks.piece={id:'00000000-0000-4000-8000-000000000001',is_active:true,status:'active',order_number:'00123',piece_name:'Lateral',traceability_code:'00000888',piece_code:'ITEM-N',machining_side_a:'BAS00270736A',machining_side_b:'BAS00270736B',machining_code:'BAS00270736A',route_steps:['cut'],completed_steps:[]};});
describe('busca da consulta pelos programas corretos',()=>{
  it('consulta ambos os lados e mostra seus programas sem usar Item N como usinagem',async()=>{
    const result=await searchOrderConsultation({mode:'barcode',text:'BAS00270736B'},'sector');
    expect(mocks.calls).toHaveLength(1);
    expect(mocks.calls[0]).toMatchObject({table:'production_pieces',active:true,filters:[
      'status.is.null,status.not.in.(cancelled,canceled,cancelado,cancelada,replaced,substituido,substituida)',
      'traceability_code.eq."BAS00270736B",machining_side_a.ilike."BAS00270736B",machining_side_b.ilike."BAS00270736B",piece_code.eq."BAS00270736B"',
    ]});
    expect(mocks.calls.every(c=>c.columns.includes('machining_side_a,machining_side_b'))).toBe(true);
    expect(result.options).toHaveLength(1);
    expect(result.options[0]).toMatchObject({code:'00000888'});
    expect(result.options[0].context).toContain('A: BAS00270736A · B: BAS00270736B');
    expect(result.options[0].context).not.toContain('Usinagem ITEM-N');
  });
  it('a busca por Item não inventa um programa quando P e Q estão vazios',async()=>{
    mocks.piece.machining_side_a=null;mocks.piece.machining_side_b=null;mocks.piece.machining_code=null;
    const result=await searchOrderConsultation({mode:'barcode',text:'ITEM-N'},'sector');
    expect(result.options).toHaveLength(1);expect(result.options[0].context).not.toContain('Usinagem');
  });
});

