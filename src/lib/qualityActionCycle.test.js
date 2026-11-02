import { describe, it, expect, vi } from 'vitest';
const mocks = vi.hoisted(()=>({ from: vi.fn(), getUser: vi.fn(async()=>({data:{user:{id:'user'}}})) }));
vi.mock('./supabaseClient',()=>({supabase:{from:mocks.from,auth:{getUser:mocks.getUser}}}));
import {closeNonconformity, saveQualityAction} from './qualityService';
describe('ciclo 5W2H',()=>{
 it('nega fechamento vazio antes de consultar ou alterar dados', async()=>{
  await expect(closeNonconformity('nc',{notes:'  '})).rejects.toThrow('justificativa'); expect(mocks.from).not.toHaveBeenCalled();
 });
 it('nega ação sem responsável/prazo e verificação sem evidência/eficácia',async()=>{
  await expect(saveQualityAction({what:'Ajustar'})).rejects.toThrow('responsável');
  const action={what:'Ajustar',who_owner_name:'Responsável',when_deadline:'2026-10-01',status:'verified'};
  await expect(saveQualityAction(action)).rejects.toThrow('evidência');
  await expect(saveQualityAction({...action,result_notes:'Evidência'})).rejects.toThrow('eficácia');
 });
 it('falha com consulta negada e ação pendente antes de atualizar NC',async()=>{
  const query={select:()=>query,eq:vi.fn()}; mocks.from.mockReturnValue(query);
  query.eq.mockResolvedValueOnce({error:new Error('Consulta negada')});
  await expect(closeNonconformity('nc',{notes:'Resultado'})).rejects.toThrow('Consulta negada');
  query.eq.mockResolvedValueOnce({data:[{status:'pending',efficacy_verified:false}]});
  await expect(closeNonconformity('nc',{notes:'Resultado'})).rejects.toThrow('eficácia');
 });
});

it('rejects invalid costs and unsafe evidence links before requesting a quality write', async () => {
  const action = { what: 'Ajustar', who_owner_name: 'Responsável', when_deadline: '2026-10-01', status: 'pending' };
  await expect(saveQualityAction({ ...action, how_much: -1 })).rejects.toThrow('custo estimado');
  await expect(saveQualityAction({ ...action, how_much: 'abc' })).rejects.toThrow('custo estimado');
  await expect(saveQualityAction({ ...action, evidence_url: 'javascript:alert(1)' })).rejects.toThrow('HTTP ou HTTPS');
});
