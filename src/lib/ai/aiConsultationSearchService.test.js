import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks=vi.hoisted(()=>({search:vi.fn(),allowed:true,scope:null}));
vi.mock('@/config/appRoutes',()=>({canUserViewRoute:()=>mocks.allowed}));
vi.mock('@/lib/orderConsultationService',()=>({searchOrderConsultation:mocks.search}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope,workspaceError:()=>Object.assign(new Error('scope changed'),{code:'SECTOR_CONTEXT_CHANGED'})}));
import { answerConsultationQuestion as answer } from './aiConsultationSearchService';
const user={id:'actor',active:true};
const id='11111111-1111-4111-8111-111111111111';
beforeEach(()=>{vi.clearAllMocks();mocks.allowed=true;mocks.scope={id:'sector',generation:1};mocks.search.mockResolvedValue({sector_id:'sector',options:[{kind:'order',id,code:'000123',label:'Pedido'}],has_more:false});});
describe('leitura canônica e navegação da IA',()=>{
  it('não consulta registros nem modelo para navegação sem dados internos',async()=>{
    const r=await answer('buscar pedido 000123',{user,includeData:false});
    expect(mocks.search).not.toHaveBeenCalled();expect(r.actions[0].path).toBe('/consulta-pedidos?searchMode=order&searchText=000123');
  });
  it('faz uma única busca restrita e preserva o UUID real e filtros',async()=>{
    const signal=new AbortController().signal;
    const r=await answer('buscar pedido 000123 peças bloqueadas',{user,signal});
    expect(mocks.search).toHaveBeenCalledExactlyOnceWith({mode:'order',text:'000123'},'sector',signal);
    expect(r.actions[0].path).toBe(`/consulta-pedidos?kind=order&id=${id}&status=blocked`);
    expect(r.content).toContain('Localizei');
  });
  it('pede escolha quando um código representa vários registros, sem presumir vínculo',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',options:[{kind:'order',id,code:'000123',label:'Pedido'},{kind:'order',id:'22222222-2222-4222-8222-222222222222',code:'0001234',label:'Pedido'}],has_more:false});
    const r=await answer('buscar pedido 000123',{user});expect(r.content).toContain('Escolha');expect(r.actions).toHaveLength(2);
  });
  it('não inventa contagem/UUID quando não encontra registros',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',options:[],has_more:false});
    const r=await answer('buscar pedido 000123',{user});expect(r.content).toContain('Nenhum registro autorizado');expect(r.actions[0].path).not.toContain('kind=');
  });
  it('exige permissão e não faz consulta se ela estiver negada',async()=>{
    mocks.allowed=false;const r=await answer('buscar pedido 000123',{user});expect(r.actions).toEqual([]);expect(mocks.search).not.toHaveBeenCalled();
  });
  it.each([{sector_id:'other',options:[]},{sector_id:'sector',options:[{kind:'order',id:'000123'}]}])('rejeita resposta incompatível com o contrato/escopo',async result=>{
    mocks.search.mockResolvedValue(result);await expect(answer('buscar pedido 000123',{user})).rejects.toThrow('não confirmou');
  });
  it('descarta resposta atrasada após troca de setor',async()=>{
    mocks.search.mockImplementation(async()=>{mocks.scope={id:'other',generation:2};return{sector_id:'sector',options:[]};});
    await expect(answer('buscar pedido 000123',{user})).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});
  });
  it('respeita cancelamento antes de qualquer consulta',async()=>{
    const c=new AbortController();c.abort();await expect(answer('buscar pedido 000123',{user,signal:c.signal})).rejects.toMatchObject({name:'AbortError'});expect(mocks.search).not.toHaveBeenCalled();
  });
  it('mantém perguntas não relacionadas no fluxo existente',async()=>{expect(await answer('qual a produtividade hoje?',{user})).toBeNull();expect(mocks.search).not.toHaveBeenCalled();});
  it('mantém conversa geral funcional quando ainda não há contexto de setor',async()=>{mocks.scope=null;expect(await answer('vamos conversar sobre liderança',{user})).toBeNull();expect(mocks.search).not.toHaveBeenCalled();});
});
