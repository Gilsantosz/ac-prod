import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc, from, state } = vi.hoisted(() => ({rpc:vi.fn(),from:vi.fn(),state:{responses:[],signals:[]}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc,from}}));
vi.mock('@/lib/auditLog',()=>({auditLog:vi.fn(),AUDIT_ACTIONS:{}}));
vi.mock('@/lib/collectionTeamHistory',()=>({enrichCollectionTeamHistory:async rows=>rows}));
import { getCollectionHistory, getCollectionHistoryCount, getCollectionPieceStatuses } from '@/lib/collectionService';
const uuid=i=>`00000000-0000-4000-8000-${String(i).padStart(12,'0')}`;
beforeEach(()=>{vi.clearAllMocks();state.responses=[];state.signals=[];rpc.mockImplementation((name,args)=>{
 const response=state.responses.shift()??{data:args?.p_piece_ids?.map(id=>({id,status:'active',current_stage:'edge',replacement_status:'none'}))||[],error:null};
 const query={then(resolve,reject){return Promise.resolve(response).then(resolve,reject);},abortSignal(signal){state.signals.push(signal);return query;}};return query;
});});
describe('estado atual das peças pelo RPC limitado50',()=>{
 it('deduplica somente IDs de entrada, preserva105 resultados em3lotes50/50/5 e não usaGET amplo',async()=>{
  const ids=Array.from({length:105},(_,i)=>uuid(i));const pieces=await getCollectionPieceStatuses([...ids,ids[0],null,'']);expect(pieces.map(p=>p.id)).toEqual(ids);expect(rpc.mock.calls.map(([,a])=>a.p_piece_ids.length)).toEqual([50,50,5]);expect(rpc.mock.calls.every(([name])=>name==='get_collection_piece_statuses_v1')).toBe(true);expect(from).not.toHaveBeenCalled();
 });
 it('countpropagaAbortSignal e mantémresultado numérico',async()=>{const ac=new AbortController();state.responses=[{data:51,error:null}];expect(await getCollectionHistoryCount({cellName:'Corte',signal:ac.signal})).toBe(51);expect(state.signals).toEqual([ac.signal]);expect(rpc.mock.calls[0][0]).toBe('get_collection_history_count');expect(rpc.mock.calls[0][1].p_cell_name).toBe('Corte');});
 it('zeroIDs não chamaRPC',async()=>{expect(await getCollectionPieceStatuses([null,''])).toEqual([]);expect(rpc).not.toHaveBeenCalled();});
 it('propaga o mesmoAbortSignal a todos os lotes',async()=>{const signal=new AbortController().signal;await getCollectionPieceStatuses(Array.from({length:101},(_,i)=>uuid(i)),{signal});expect(state.signals).toEqual([signal,signal,signal]);});
 it('aborto prévio impede emissão',async()=>{const ac=new AbortController();ac.abort();await expect(getCollectionPieceStatuses([uuid(1)],{signal:ac.signal})).rejects.toMatchObject({name:'AbortError'});expect(rpc).not.toHaveBeenCalled();});
 it('aborto enquanto lote50 aguarda impede segundo lote e resposta obsoleta',async()=>{
  const ac=new AbortController();let resolve;const pending=new Promise(r=>{resolve=r;});state.responses=[pending];const work=getCollectionPieceStatuses(Array.from({length:60},(_,i)=>uuid(i)),{signal:ac.signal});ac.abort();resolve({data:[{id:uuid(0)}],error:null});await expect(work).rejects.toMatchObject({name:'AbortError'});expect(rpc).toHaveBeenCalledTimes(1);expect(state.signals).toEqual([ac.signal]);
 });
 it('erro nosegundolote preserva código e não retornaestado parcial',async()=>{state.responses=[{data:[{id:uuid(0)}],error:null},{data:null,error:{code:'57014',message:'statement timeout'}}];await expect(getCollectionPieceStatuses(Array.from({length:101},(_,i)=>uuid(i)))).rejects.toMatchObject({code:'57014'});expect(rpc).toHaveBeenCalledTimes(2);});
 it('histórico passa sinal noRPC original e enriquecimento sem trocar decisão/etapa imutáveis',async()=>{
  const ac=new AbortController();state.responses=[{data:[{id:'read',piece_id:uuid(1),result_status:'rejected',operation_name:'cut',traceability_code:'ORIGINAL',lot_code:'ORIGINAL-LOT'}],error:null},{data:[{id:uuid(1),status:'replaced',replacement_status:'replaced',current_stage:'edge',traceability_code:'NEW',lot_code:'NEW-LOT'}],error:null}];
  const [row]=await getCollectionHistory({cellName:'Corte',status:'rejected',signal:ac.signal});expect(state.signals).toEqual([ac.signal,ac.signal]);expect(row).toMatchObject({event_status:'rejected',reading_stage_name:'cut',current_stage_name:'cut',piece_current_stage:'edge',piece_status:'replaced',traceability_code:'ORIGINAL',lot_code:'ORIGINAL-LOT'});expect(rpc.mock.calls.map(([n])=>n)).toEqual(['get_collection_history','get_collection_piece_statuses_v1']);
 });
});
