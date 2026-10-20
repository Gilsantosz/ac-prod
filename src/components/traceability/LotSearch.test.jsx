import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks=vi.hoisted(()=>({search:vi.fn(),lots:vi.fn(),scope:{id:'LSM',generation:1}}));
vi.mock('@/lib/traceabilityPieceSearch',()=>({searchTraceabilityPieces:mocks.search}));
vi.mock('@/lib/productionHistoryService',()=>({fetchTraceabilityBoardLots:mocks.lots}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>({context:mocks.scope})}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'operator',role:'admin',active:true}})}));
import LotSearch from './LotSearch';
let client;
const piece={id:'piece-1',traceability_code:'000123',piece_name:'PAINEL CERTO',general_lot_code:'15921',order_number:'00146',customer_name:'CLIENTE CERTO',machining_side_a:'P010A',machining_side_b:'P010B',status:'replacement_requested',current_stage:'edge',route_progress:[{step_name:'cut',total:1,collected:1},{step_name:'edge',total:1,collected:0}],readings:[]};
function Harness(){const navigate=useNavigate();return <><button onClick={()=>navigate('/rastreabilidade?tab=search&q=000456')}>Outra consulta</button><LotSearch /></>;}
const mount=()=>{client=new QueryClient({defaultOptions:{queries:{retry:false}}});return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/rastreabilidade?tab=search&q=000123']}><Harness /></MemoryRouter></QueryClientProvider>);};
beforeEach(()=>{mocks.scope={id:'LSM',generation:1};mocks.search.mockReset().mockResolvedValue({pieces:[piece],has_more:false});mocks.lots.mockReset().mockResolvedValue([]);});
afterEach(()=>{cleanup();client?.clear();});
describe('busca individual dentro do Kanban',()=>{
  it('mostra a peça, seus códigos, pedido, lote e etapas sem exibir o resumo agregado do pedido',async()=>{
    mount();const card=await screen.findByRole('article',{name:'Rastreabilidade da peça 000123'});
    expect(within(card).getByRole('heading',{name:'PAINEL CERTO'})).toBeInTheDocument();
    expect(within(card).getByText('15921')).toBeInTheDocument();expect(within(card).getByText('00146')).toBeInTheDocument();
    expect(within(card).getByText('A: P010A · B: P010B')).toBeInTheDocument();
    expect(within(card).getByText('Reposição solicitada')).toBeInTheDocument();
    expect(within(card).getByRole('list',{name:'Etapas da peça'})).toHaveTextContent('CorteConcluídaBordoPendente');
    expect(within(card).getByRole('link',{name:'Abrir detalhes desta peça'})).toHaveAttribute('href','/consulta-pedidos?kind=piece&id=piece-1');
    expect(mocks.lots).not.toHaveBeenCalled();expect(screen.queryByText(/Pedido · .*completo/)).not.toBeInTheDocument();
  });
  it('lista todas as peças de usinagem repetida e permite consultar a próxima página',async()=>{
    mocks.search.mockResolvedValueOnce({pieces:[piece],has_more:true,next_after:'piece-1'}).mockResolvedValue({pieces:[{...piece,id:'piece-2',traceability_code:'000124',piece_name:'OUTRA PEÇA DO PROGRAMA'}],has_more:false});
    mount();await screen.findByRole('article');
    await userEvent.click(screen.getByRole('button',{name:'Ver mais peças correspondentes'}));
    expect(await screen.findByRole('heading',{name:'OUTRA PEÇA DO PROGRAMA'})).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(2);
    expect(mocks.search.mock.calls.at(-1)[0]).toMatchObject({after:'piece-1'});
  });
  it('expõe falha e nova tentativa sem apresentar nenhum resultado como confirmação de vazio',async()=>{
    mocks.search.mockRejectedValueOnce(new Error('Consulta indisponível'));
    mount();expect(await screen.findByRole('alert')).toHaveTextContent('Consulta indisponível');
    expect(screen.queryByText(/Nenhum resultado encontrado/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button',{name:'Tentar novamente'}));
    expect(await screen.findByRole('heading',{name:'PAINEL CERTO'})).toBeInTheDocument();
  });
  it('retira imediatamente a peça anterior enquanto outro código é digitado',async()=>{
    mount();await screen.findByRole('heading',{name:'PAINEL CERTO'});
    mocks.search.mockResolvedValue({pieces:[],has_more:false});
    const input=screen.getByRole('textbox',{name:'Buscar na rastreabilidade'});
    await userEvent.clear(input);await userEvent.type(input,'OUTRO_CODIGO');
    expect(screen.queryByRole('heading',{name:'PAINEL CERTO'})).not.toBeInTheDocument();
    expect(await screen.findByText(/Nenhum resultado encontrado/)).toHaveTextContent('OUTRO_CODIGO');
  });
  it('sincroniza uma nova consulta por URL reutilizando a página e descarta os filtros do código anterior',async()=>{
    mount();await screen.findByRole('heading',{name:'PAINEL CERTO'});
    await userEvent.type(screen.getByLabelText('Filtrar peças pelo lote geral'),'15921');
    mocks.search.mockResolvedValue({pieces:[{...piece,id:'piece-2',traceability_code:'000456',piece_name:'NOVO PRODUTO'}],has_more:false});
    await userEvent.click(screen.getByRole('button',{name:'Outra consulta'}));
    expect(await screen.findByRole('heading',{name:'NOVO PRODUTO'})).toBeInTheDocument();
    expect(screen.queryByRole('heading',{name:'PAINEL CERTO'})).not.toBeInTheDocument();
    expect(screen.getByRole('textbox',{name:'Buscar na rastreabilidade'})).toHaveValue('000456');
    expect(mocks.search.mock.calls.at(-1)[0]).toMatchObject({text:'000456',lotCode:'',orderCode:''});
  });
  it('atualiza etapas sem converter uma reposição solicitada em concluída por inferência',async()=>{
    mount();await screen.findByRole('heading',{name:'PAINEL CERTO'});
    mocks.search.mockResolvedValue({pieces:[{...piece,route_progress:piece.route_progress.map(step=>({...step,collected:1}))}],has_more:false});
    await userEvent.click(screen.getByRole('button',{name:'Atualizar busca'}));
    expect(await screen.findByText('Reposição solicitada')).toBeInTheDocument();
    expect(within(screen.getByRole('list',{name:'Etapas da peça'})).getAllByText('Concluída')).toHaveLength(2);
  });
  it('identifica o Item legado sem apresentá-lo como programa A ou B',async()=>{
    mocks.search.mockResolvedValue({pieces:[{...piece,matched_by:'piece_code',piece_code:'ITEM-ORIGEM',machining_code:'ITEM-ORIGEM',machining_side_a:null,machining_side_b:null}],has_more:false});
    mount();await screen.findByRole('heading',{name:'PAINEL CERTO'});
    expect(screen.getByText('Item na origem')).toBeInTheDocument();expect(screen.getByText('ITEM-ORIGEM')).toBeInTheDocument();
    expect(screen.getByText('Não informada')).toBeInTheDocument();
    expect(screen.queryByText(/A: ITEM-ORIGEM|B: ITEM-ORIGEM/)).not.toBeInTheDocument();
  });
});
