import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { decorateConsultationPieces } from '@/lib/orderConsultationModel.mjs';
import { parseConsultationQuestion } from '../../../shared/consultationSearchIntent.mjs';
import { profileAuthorizationRevision } from '@/lib/profileAuthorizationRevision';
const mocks=vi.hoisted(()=>({search:vi.fn(),load:vi.fn(),allowed:true,pcpAllowed:true,scope:null}));
vi.mock('@/config/appRoutes',()=>({canUserViewRoute:(_user,route)=>route==='/pcp'?mocks.pcpAllowed:mocks.allowed}));
vi.mock('@/lib/orderConsultationService',()=>({searchOrderConsultation:mocks.search,loadOrderConsultation:mocks.load}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope,workspaceError:()=>Object.assign(new Error('scope changed'),{code:'SECTOR_CONTEXT_CHANGED'})}));
import { answerConsultationQuestion as answer } from './aiConsultationSearchService';
const user={id:'actor',active:true};
const id='11111111-1111-4111-8111-111111111111';
const uuid = n => `22222222-2222-4222-8222-${String(n).padStart(12,'0')}`;
const rawPiece = (n, extra = {}) => ({id:uuid(n),is_active:true,quantity:1,piece_name:'PAINEL 2600X120X18X120MM FREIJO IMPERIAL',length:120,width:2600,height:120,thickness:18,material:'MDF FREIJO IMPERIAL',traceability_code:`0000000${n}`,route_steps:['cut','edge'],completed_steps:['cut'],...extra});
const snapshot = (rows = [rawPiece(1)], extra = {}) => ({found:true,sector_id:'sector',as_of:'2026-10-29T15:30:00Z',target:{kind:'order',id,code:'000123'},rows:decorateConsultationPieces(rows),...extra});
const clients = [];
const client = () => { const value = new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}}); clients.push(value); return value; };
beforeEach(()=>{vi.clearAllMocks();mocks.allowed=true;mocks.pcpAllowed=true;mocks.scope={id:'sector',generation:1,accountId:user.id};mocks.search.mockResolvedValue({sector_id:'sector',options:[{kind:'order',id,code:'000123',label:'Pedido'}],has_more:false});mocks.load.mockResolvedValue(snapshot());});
afterEach(()=>{clients.splice(0).forEach(value=>value.clear());vi.useRealTimers();});
describe('leitura canônica e navegação da IA',()=>{
  it('não consulta registros nem modelo para navegação sem dados internos',async()=>{
    const r=await answer('buscar pedido 000123',{user,includeData:false});
    expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();expect(r.actions[0].path).toBe('/consulta-pedidos?searchMode=order&searchText=000123');
  });

  it.each([
    'pedido000123 medida2600x1200abc',
    'peças não bloqueadas do pedido000123',
    'não quero reposições no pedido000123',
    'sem Sorrento no pedido000123',
  ])('pede esclarecimento de filtros inválidos ou negados sem ler produção: %s',async question=>{
    const intent=parseConsultationQuestion(question);
    expect(intent.clarification).toEqual(expect.any(String));
    const r=await answer(question,{user});
    expect(r.content).toBe(intent.clarification);expect(r.actions).toEqual([]);
    expect(r.consultationRequest).toEqual({searchMode:'order',searchText:'000123'});
    expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
  });

  it.each(['medida2600x1200abc','não bloqueadas','não quero reposições'])('não reaplica o filtro anterior ao pedir esclarecimento no follow-up: %s',async question=>{
    const r=await answer(question,{user,history:[{role:'user',content:'pedido000123 medidas500x150 peças bloqueadas'}]});
    expect(r.content).toEqual(expect.any(String));expect(r.content).not.toContain('Encontrei');expect(r.actions).toEqual([]);
    expect(r.contextPatch.lastConsultationSearch.request).toEqual({searchMode:'order',searchText:'000123'});
    expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
  });
  it('faz uma única busca restrita e preserva o UUID real e filtros',async()=>{
    const signal=new AbortController().signal;
    const r=await answer('buscar pedido 000123 peças bloqueadas',{user,signal});
    expect(mocks.search).toHaveBeenCalledExactlyOnceWith({mode:'order',text:'000123',authorizationRevision:profileAuthorizationRevision(user,user.permissions)},'sector',signal);
    expect(r.actions[0].path).toBe(`/consulta-pedidos?kind=order&id=${id}&status=blocked`);
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith({kind:'order',id},'sector',signal);
    expect(r.content).toContain('Pedido 000123');expect(r.content).toContain('Composição completa');
  });
  it('pede escolha quando um código representa vários registros, sem presumir vínculo',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',options:[{kind:'order',id,code:'0001234',label:'Pedido'},{kind:'order',id:uuid(2),code:'0001235',label:'Pedido'}],has_more:false});
    const r=await answer('buscar pedido 000123',{user});expect(r.content).toContain('Escolha');expect(r.actions).toHaveLength(2);expect(mocks.load).not.toHaveBeenCalled();
  });
  it('não inventa contagem/UUID quando não encontra registros',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',options:[],has_more:false});
    const r=await answer('buscar pedido 000123',{user});expect(r.content).toContain('Pedido “000123” não encontrado');expect(r.actions[0].path).not.toContain('kind=');expect(mocks.load).not.toHaveBeenCalled();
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

  it('aplica medidas completas exatas com a sequência de quatro dimensões da descrição, sem girar eixos',async()=>{
    mocks.load.mockResolvedValue(snapshot([rawPiece(1),rawPiece(2,{piece_name:'PAINEL 2600X1200X18MM'}),rawPiece(3,{piece_name:'PAINEL 2600X120,5X18MM'}),rawPiece(4,{piece_name:'PAINEL 2600X120X6X120MM',thickness:6})]));
    const r=await answer('buscar pedido 000123 medida 2600x120',{user});
    expect(r.content).toContain('Encontrei 2 peça(s) com quantidade válida em 2 registro(s)');
    expect(r.content).toContain('2600 × 120 × 18 × 120 mm');expect(r.content).toContain('2600 × 120 × 6 × 120 mm');
    expect(r.content).not.toContain('2600X1200');expect(r.content).not.toContain('2600X120,5');
    expect(r.actions[0].path).toContain('pieceSearch=2600x120mm');
  });

  it('mostra nome, rastreabilidade, material, situação, etapas comprovadas, horário e fonte sem inventar célula',async()=>{
    const r=await answer('buscar pedido 000123',{user});
    for(const text of ['PAINEL 2600X120X18X120MM','rastreabilidade 00000001','MDF FREIJO IMPERIAL','Pendente','etapas pendentes: Borda','29/10/2026','12:30:00','Fonte: composição autorizada'])expect(r.content).toContain(text);
    expect(r.content).not.toMatch(/célula.*(?:LSM|Corte)/i);
  });

  it('totaliza o filtro completo, apresenta até cinco exemplos e distingue registros de quantidade',async()=>{
    mocks.load.mockResolvedValue(snapshot(Array.from({length:8},(_,n)=>rawPiece(n+1,{quantity:2}))));
    const r=await answer('buscar pedido 000123 peças 2600x120',{user});
    expect(r.content).toContain('Encontrei 16 peça(s) com quantidade válida em 8 registro(s)');expect(r.content).toContain('Primeiros 5');
    expect(r.content.match(/• /g)).toHaveLength(5);expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('distingue quantidade inválida de zero conhecido e não estima peças',async()=>{
    mocks.load.mockResolvedValue(snapshot([rawPiece(1,{quantity:null}),rawPiece(2,{quantity:2})]));
    const r=await answer('pedido 000123',{user});
    expect(r.content).toContain('2 registro(s), 2 peça(s) com quantidade válida');expect(r.content).toContain('1 registro(s) com quantidade inválida');
  });

  it('resolve um único número exato entre aliases semelhantes sem carregar as demais composições',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:'order',id,code:'000123'},{kind:'order',id:uuid(2),code:'0001239'}]});
    const r=await answer('pedido 000123',{user});expect(r.content).toContain('Composição completa');expect(mocks.load).toHaveBeenCalledTimes(1);expect(mocks.load.mock.calls[0][0]).toEqual({kind:'order',id});
  });

  it.each(['order','lot'])('pede escolha até para um único código apenas semelhante de %s',async mode=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:mode,id,code:'1495670'}]});
    const r=await answer(`${mode==='order'?'pedido':'lote'} 149567`,{user});expect(r.content).toContain('código semelhante');expect(r.content).toContain('Escolha');expect(mocks.load).not.toHaveBeenCalled();
  });

  it.each([true,false])('não resolve coincidência exata ambígua ou página truncada: has_more=%s',async more=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:more,options:[{kind:'order',id,code:'000123'},{kind:'order',id:uuid(2),code:'000123'}]});
    const r=await answer('pedido 000123',{user});expect(r.content).toContain('Escolha');expect(mocks.load).not.toHaveBeenCalled();
  });

  it('explica medida recebida mas não aplicada quando o pedido não existe, sem buscar peças globais',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',options:[],has_more:false});
    const r=await answer('2600x120',{user,history:[{role:'user',content:'pedido 149567'}]});
    expect(r.content).toContain('Pedido “149567” não encontrado');expect(r.content).toContain('2600x120');expect(r.content).toContain('não foi aplicado');
    expect(mocks.search).toHaveBeenCalledExactlyOnceWith({mode:'order',text:'149567',authorizationRevision:profileAuthorizationRevision(user,user.permissions)},'sector',undefined);expect(mocks.load).not.toHaveBeenCalled();
  });

  it('aplica medida no pedido de um follow-up e conserva escopo e filtro no contexto',async()=>{
    const r=await answer('2600x120',{user,history:[{role:'user',content:'pedido 000123'}]});
    expect(r.content).toContain('Encontrei 1 peça(s) com quantidade válida em 1 registro(s)');
    expect(r.contextPatch.lastConsultationSearch).toMatchObject({accountId:user.id,sectorId:'sector',generation:1,request:{searchText:'000123',pieceSearch:'2600x120mm'}});
  });

  it('retém a medida recebida antes do pedido e aplica os dois sobre dados reais',async()=>{
    const r=await answer('pedido 000123',{user,history:[{role:'user',content:'2600x120'}]});
    expect(r.content).toContain('medidas exatas 2600x120 mm');expect(r.content).toContain('Encontrei 1 peça(s) com quantidade válida em 1 registro(s)');expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('histórico recente prevalece sobre contexto persistido e quebra a cadeia após outro assunto',async()=>{
    const r=await answer('2600x120',{user,history:[{role:'user',content:'pedido 000123'},{role:'user',content:'qual a produtividade hoje?'}],conversationContext:{lastConsultationSearch:{accountId:user.id,sectorId:'sector',generation:1,request:{kind:'order',id}}}});
    expect(r.content).toContain('Informe o lote');expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
  });

  it('não trata faltantes do CSV como pendências de roteiro sem projeção validada',async()=>{
    const r=await answer('pedido 000123 faltantes do CSV',{user});expect(r.content).toContain('conciliação persistida e validada');expect(r.content).not.toContain('Resultado dos filtros');expect(mocks.load).not.toHaveBeenCalled();
  });

  it('distingue registro encerrado de zero e informa que o filtro não foi aplicado',async()=>{
    mocks.load.mockResolvedValue({found:false,sector_id:'sector',production_closed:true,history_search:'15954 / x'});
    const r=await answer('pedido 000123 peças 2600x120',{user});expect(r.content).toContain('encerrado');expect(r.content).toContain('histórico de importações PCP');expect(r.content).toContain('não foi aplicado');expect(r.content).not.toContain('0 peça(s)');expect(r.actions[0].path).toBe('/pcp?tab=history&historySearch=15954%20%2F%20x');
  });

  it('não oferece rota de histórico PCP sem permissão de leitura dessa tela',async()=>{
    mocks.pcpAllowed=false;mocks.load.mockResolvedValue({found:false,sector_id:'sector',production_closed:true,history_search:'15954'});
    const r=await answer('pedido 000123',{user});expect(r.content).toContain('responsável');expect(r.content).not.toContain('PCP');expect(r.actions.every(action=>!action.path.startsWith('/pcp'))).toBe(true);
  });

  it('não declara total histórico para detalhes arquivados e identifica a população ativa disponível',async()=>{
    mocks.load.mockResolvedValue(snapshot(undefined,{target:{kind:'order',id,code:'000123',archived:true}}));
    const r=await answer('pedido 000123',{user});expect(r.content).toContain('registros ativos disponíveis');expect(r.content).toContain('não representam o total histórico');expect(r.content).not.toContain('Composição completa');
  });

  it('consulta peça de reposição na população física correspondente, como a tela',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:'piece',id,code:'00001234'}]});
    mocks.load.mockResolvedValue(snapshot([rawPiece(1,{id,is_replacement:true})],{target:{kind:'piece',id,code:'00001234'}}));
    const r=await answer('rastreabilidade 00001234',{user});expect(r.content).toContain('Reposições');expect(r.content).toContain('Encontrei 1 peça(s) com quantidade válida em 1 registro(s)');
  });

  it('pedido de desenho abre o modal da peça no próprio chat, sem navegar',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:'piece',id,code:'00001234'}]});
    mocks.load.mockResolvedValue(snapshot([rawPiece(1,{id})],{target:{kind:'piece',id,code:'00001234'}}));
    const r=await answer('mostre o desenho da peça 00001234',{user});
    expect(r.openPieceId).toBe(id);expect(r.actions[0]).toEqual({action:'open_piece_detail',pieceId:id,label:'Ver desenho e 3D'});
    expect(r.content).toContain('Abri o desenho e o 3D da peça');
  });

  it('entende "desenho 00001234" como pedido de peça',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:'piece',id,code:'00001234'}]});
    mocks.load.mockResolvedValue(snapshot([rawPiece(1,{id})],{target:{kind:'piece',id,code:'00001234'}}));
    const r=await answer('desenho 00001234',{user});expect(r.openPieceId).toBe(id);
  });

  it('consulta comum de peça oferece o desenho sem abrir sozinho',async()=>{
    mocks.search.mockResolvedValue({sector_id:'sector',has_more:false,options:[{kind:'piece',id,code:'00001234'}]});
    mocks.load.mockResolvedValue(snapshot([rawPiece(1,{id})],{target:{kind:'piece',id,code:'00001234'}}));
    const r=await answer('rastreabilidade 00001234',{user});expect(r.openPieceId).toBeNull();expect(r.actions[0].action).toBe('open_piece_detail');
  });

  it('usa o UUID canônico do contexto sem repetir busca de identificadores',async()=>{
    const r=await answer('2600x120',{user,conversationContext:{lastConsultationSearch:{accountId:user.id,sectorId:'sector',generation:1,request:{kind:'order',id}}}});
    expect(r.content).toContain('Encontrei 1 peça(s) com quantidade válida em 1 registro(s)');expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('descarta contexto persistido de outro ator',async()=>{
    const r=await answer('2600x120',{user,conversationContext:{lastConsultationSearch:{accountId:'other',sectorId:'sector',generation:1,request:{kind:'order',id}}}});
    expect(r.content).toContain('Informe o lote');expect(mocks.search).not.toHaveBeenCalled();expect(mocks.load).not.toHaveBeenCalled();
  });

  it('não converte indisponibilidade de busca ou composição em resultado zero',async()=>{
    mocks.search.mockRejectedValueOnce(new Error('conexão indisponível'));
    await expect(answer('pedido 000123',{user})).rejects.toThrow('conexão indisponível');
    mocks.load.mockRejectedValueOnce(new Error('composição indisponível'));
    await expect(answer('pedido 000123',{user})).rejects.toThrow('composição indisponível');
  });

  it.each([{sector_id:'other'},{target:{kind:'order',id:uuid(2)}},{as_of:null},{rows:[rawPiece(1)]}])('recusa composição inválida ou de outro alvo: %j',async extra=>{
    mocks.load.mockResolvedValue(snapshot(undefined,extra));await expect(answer('pedido 000123',{user})).rejects.toThrow(/não confirmou|não foi possível confirmar/i);
  });

  it('descarta composição atrasada após troca de geração',async()=>{
    mocks.load.mockImplementationOnce(async()=>{mocks.scope={...mocks.scope,generation:2};return snapshot();});
    await expect(answer('pedido 000123',{user})).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});
  });

  it('não reutiliza cache da página sem revisão de permissão e compartilha refinamentos do Copilot',async()=>{
    const queryClient=client();queryClient.setQueryData(['order-consultation','sector',1,'order',id],snapshot());
    const r=await answer('pedido 000123 peças 2600x120',{user,queryClient});expect(r.content).toContain('Encontrei');expect(mocks.load).toHaveBeenCalledTimes(1);
    await answer('pedido 000123 peças bloqueadas',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('isola cache por permissões, célula e células gerenciadas, sem invalidar ordenações equivalentes',async()=>{
    const queryClient=client();
    const profile={...user,role:'supervisor',cell:'A',managed_cells:['A','B'],permissions:{consultation:true,details:true}};
    await answer('pedido 000123',{user:profile,queryClient});expect(mocks.load).toHaveBeenCalledTimes(1);
    await answer('pedido 000123',{user:{...profile,managed_cells:['B','A'],permissions:{details:true,consultation:true}},queryClient});expect(mocks.load).toHaveBeenCalledTimes(1);
    await answer('pedido 000123',{user:{...profile,cell:'B'},queryClient});expect(mocks.load).toHaveBeenCalledTimes(2);
    await answer('pedido 000123',{user:{...profile,managed_cells:['A']},queryClient});expect(mocks.load).toHaveBeenCalledTimes(3);
    await answer('pedido 000123',{user:{...profile,permissions:{...profile.permissions,details:false}},queryClient});expect(mocks.load).toHaveBeenCalledTimes(4);
  });

  it('renova composição após 10s ou invalidação e nunca compartilha geração diferente',async()=>{
    vi.useFakeTimers();const queryClient=client();
    await answer('pedido 000123',{user,queryClient});await answer('pedido 000123',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_001);await answer('pedido 000123',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(2);
    await queryClient.invalidateQueries({queryKey:['order-consultation'],refetchType:'none'});await answer('pedido 000123',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(3);
    mocks.scope={...mocks.scope,generation:2};await answer('pedido 000123',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(4);
  });

  it('não reaproveita cache quando o ator não foi confirmado',async()=>{
    delete mocks.scope.accountId;const queryClient=client();queryClient.setQueryData(['order-consultation','sector',1,'order',id],snapshot());
    await answer('pedido 000123',{user,queryClient});expect(mocks.load).toHaveBeenCalledTimes(1);
  });

  it('rejeita ator diferente antes de ler dados',async()=>{
    mocks.scope={...mocks.scope,accountId:'other'};await expect(answer('pedido 000123',{user})).rejects.toMatchObject({code:'SECTOR_CONTEXT_CHANGED'});expect(mocks.search).not.toHaveBeenCalled();
  });

  it('cancela a espera de composição compartilhada sem abortar a página e sem resposta tardia',async()=>{
    let resolve;let underlyingSignal;const queryClient=client();const controller=new AbortController();
    mocks.load.mockImplementationOnce((_target,_sector,signal)=>{underlyingSignal=signal;return new Promise(done=>{resolve=done;});});
    const pending=answer('pedido 000123',{user,queryClient,signal:controller.signal});
    await vi.waitFor(()=>expect(mocks.load).toHaveBeenCalledTimes(1));controller.abort();
    await expect(pending).rejects.toMatchObject({name:'AbortError'});expect(underlyingSignal.aborted).toBe(false);resolve(snapshot());
  });
});
