import { describe, it, expect, vi, beforeEach } from 'vitest';
const { rpc }=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc}}));
import { enrichCollectionTeamHistory } from './collectionTeamHistory';
beforeEach(()=>rpc.mockReset());
describe('Participantes no histórico',()=>{
 it('enriquece em lote sem uma requisição por peça',async()=>{
   const team={id:'t1',members:[{name:'Alice'},{name:'Bob'}]};
   rpc.mockResolvedValue({data:{e1:team},error:null});
   const rows=await enrichCollectionTeamHistory([{client_event_id:'e1'},{client_event_id:'e2'}]);
   expect(rpc).toHaveBeenCalledTimes(1); expect(rows[0].collection_team).toEqual(team); expect(rows[0].team_source).toBe('server');
   expect(rows[1].collection_team).toBeNull();
 });
 it('divide histórico extenso em lotes de no máximo 100 IDs',async()=>{
   rpc.mockResolvedValue({data:{},error:null});
   await enrichCollectionTeamHistory(Array.from({length:201},(_,i)=>({client_event_id:`event-${i}`})));
   expect(rpc.mock.calls.map(call=>call[1].p_event_ids.length)).toEqual([100,100,1]);
 });
 it('não restaura uma equipe local como se fosse prova do servidor',async()=>{
   rpc.mockResolvedValue({data:null,error:{message:'denied'}});
   const rows=await enrichCollectionTeamHistory([{client_event_id:'e1',collection_team:{members:[{name:'Adulterado'}]}}]);
   expect(rows[0]).toMatchObject({collection_team:null,team_unavailable:true});
 });
 it('não faz requisição para listas vazias ou sem eventos',async()=>{
   expect(await enrichCollectionTeamHistory([])).toEqual([]);
   expect(await enrichCollectionTeamHistory([{id:'legacy'}])).toEqual([{id:'legacy'}]);
   expect(rpc).not.toHaveBeenCalled();
 });
 it('passa sinal para100IDs e aborto impede lote seguinte sem devolver equipe indisponível',async()=>{
   const ac=new AbortController();let finish;const promise=new Promise(resolve=>{finish=resolve;});
   const abortSignal=vi.fn().mockReturnValue(promise);rpc.mockReturnValue({abortSignal});
   const work=enrichCollectionTeamHistory(Array.from({length:101},(_,i)=>({client_event_id:`event-${i}`})),{signal:ac.signal});
   ac.abort();finish({data:{},error:null});
   await expect(work).rejects.toMatchObject({name:'AbortError'});
   expect(abortSignal).toHaveBeenCalledWith(ac.signal);expect(rpc).toHaveBeenCalledTimes(1);
 });

});
