import { beforeEach, describe, expect, it, vi } from 'vitest';
const { rpc }=vi.hoisted(()=>({rpc:vi.fn()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:(...args)=>{const request=Promise.resolve(rpc(...args));request.abortSignal=()=>request;return request;}}}));
import { loginOperator, getOperatorSession, clearOperatorSession, setOperatorSessionContext } from './operatorSessionService';
const team={id:'team-1',members:[{operator_id:'op-1',name:'Alice'},{operator_id:'op-2',name:'Bob'}]};
const reply=()=>({data:{success:true,session_id:'sess-1',session_token:'token-fixture',expires_at:new Date(Date.now()+3600000).toISOString(),operator:{id:'op-1',name:'Alice',cells:[{id:'cell-1',name:'Corte'}],machines:[{id:'machine-1',name:'Corte 1',cell_id:'cell-1'}]},team},error:null});
beforeEach(async()=>{vi.clearAllMocks();localStorage.clear();sessionStorage.clear();await clearOperatorSession({notifyServer:false});});
describe('Autenticação de múltiplos participantes',()=>{
 it('não persiste nem repassa IDs de interface ou matrículas adicionais',async()=>{
  rpc.mockResolvedValue(reply());
  const session=await loginOperator('alice','primary-fixture',{teammates:[{key:'ui-key',login_name:' bob ',registration:' peer-fixture '}]});
  expect(rpc).toHaveBeenCalledWith('operator_team_login_v1',expect.objectContaining({p_members:[{login_name:'bob',registration:'peer-fixture'}]}));
  expect(session.team).toEqual(team);
  for(const content of [JSON.stringify(session),JSON.stringify({...sessionStorage}),JSON.stringify({...localStorage})]){
    expect(content).not.toContain('peer-fixture');expect(content).not.toContain('ui-key');
  }
 });
 it('não concede sessão quando o servidor recusa o integrante',async()=>{
  rpc.mockResolvedValue({data:{success:false,error:'Integrante ocupado'},error:null});
  await expect(loginOperator('alice','primary-fixture',{teammates:[{login_name:'bob',registration:'peer-fixture'}]})).rejects.toThrow('Integrante ocupado');
  expect(getOperatorSession()).toBeNull();
 });
 it('recusa campos adicionais incompletos e equipe na sessão de reposição',async()=>{
  await expect(loginOperator('alice','primary-fixture',{teammates:[{login_name:'',registration:'peer-fixture'}]})).rejects.toThrow('colaboradores adicionais');
  await expect(loginOperator('alice','primary-fixture',{purpose:'replacement',teammates:[{login_name:'bob',registration:'peer-fixture'}]})).rejects.toThrow('Equipe inválida');
  expect(rpc).not.toHaveBeenCalled();
 });
 it('confirma o roster do servidor ao fixar o posto',async()=>{
  rpc.mockResolvedValueOnce(reply()).mockResolvedValueOnce({data:{success:true,cell_name:'Corte',machine_name:'Corte 1',team:{...team,cell_id:'cell-1',machine_id:'machine-1'}},error:null});
  await loginOperator('alice','primary-fixture',{teammates:[{login_name:'bob',registration:'peer-fixture'}]});
  await setOperatorSessionContext('cell-1','machine-1','Coleta');
  expect(rpc).toHaveBeenLastCalledWith('set_collection_team_context_v1',expect.objectContaining({p_session_token:'token-fixture',p_cell_id:'cell-1',p_machine_id:'machine-1'}));
  expect(getOperatorSession().team.machine_id).toBe('machine-1');
 });
});
