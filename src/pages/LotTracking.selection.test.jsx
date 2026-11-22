import {act,cleanup,render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,useLocation} from 'react-router-dom';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
const mock=vi.hoisted(()=>({page:vi.fn(),link:vi.fn(),detail:vi.fn()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'current-user',role:'admin',active:true,permission_version:1}})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>({context:{id:'LSM'}})}));
vi.mock('@/lib/lotTrackingService',async original=>({...await original(),fetchLotTrackingPage:mock.page,findTrackingBatch:mock.link,fetchGeneralLotTracking:mock.detail}));
import LotTrackingDashboard from './LotTrackingDashboard';
import LotIntegrity from './LotIntegrity';

const lots=[{batch_id:'batch-a',general_lot_code:'15587',catalogOnly:true},{batch_id:'batch-b',general_lot_code:'15855',catalogOnly:true}];
const payload=batch=>({stage_models:[],general_lots:[{...lots.find(lot=>lot.batch_id===batch),catalogOnly:false,client_lots:[],stages:[],total_pieces:10,client_lots_count:0}]});
function Location(){return <output data-testid="location">{useLocation().search}</output>;}
let client;
const mount=(Page,search='?generalLot=15587&batchId=batch-a')=>{
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/test'+search]}><Location/><Page/></MemoryRouter></QueryClientProvider>);
};
beforeEach(()=>{vi.clearAllMocks();mock.page.mockResolvedValue({general_lots:lots,totalBatches:2});mock.link.mockImplementation(async(code,batch)=>batch||lots.find(lot=>lot.general_lot_code===code)?.batch_id||null);mock.detail.mockImplementation(async({batchId})=>payload(batchId));});
afterEach(()=>{cleanup();client?.clear();});

describe.each([['Acompanhamento',LotTrackingDashboard],['Integridade',LotIntegrity]])('%s: seleção validada do lote',(label,Page)=>{
 it('mantém a escolha enquanto a URL nova é validada e não restaura dados do lote anterior',async()=>{
  let finish;
  mock.link.mockImplementation((code,batch)=>batch==='batch-b'?new Promise(resolve=>{finish=resolve;}):Promise.resolve('batch-a'));
  const user=userEvent.setup();mount(Page);
  if (label === 'Integridade') {
    await screen.findByText('Pedidos do lote 15587', {exact:true});
    await user.click(screen.getByRole('button', {name:'Trocar lote'}));
    await user.click(await screen.findByRole('button', {name:'15855', exact:true}));
  } else {
    await screen.findByRole('heading', {name:'15587'});
    await user.click(await screen.findByRole('button', {name:'Lote 15855 Consultar andamento e previsão'}));
  }
  await waitFor(()=>expect(mock.link).toHaveBeenCalledWith('15855','batch-b',expect.any(AbortSignal)));
  expect(screen.getByTestId('location')).toHaveTextContent('batchId=batch-b');
  await act(async()=>{await Promise.resolve();});
  expect(screen.getByTestId('location')).toHaveTextContent('generalLot=15855');
  const previous = label === 'Integridade'
    ? screen.queryByText('Pedidos do lote 15587', {exact:true})
    : screen.queryByRole('heading', {name:'15587'});
  expect(previous).not.toBeInTheDocument();
  await act(async()=>{finish('batch-b');});
  if (label === 'Integridade') await screen.findByText('Pedidos do lote 15855', {exact:true});
  else await screen.findByRole('heading', {name:'15855'});
  await waitFor(()=>expect(screen.getByTestId('location')).toHaveTextContent('batchId=batch-b'));
  expect(screen.getByTestId('location')).not.toHaveTextContent('batchId=batch-a');
 });
 it('não consulta um lote cujo vínculo foi negado ou não existe',async()=>{
  mock.link.mockRejectedValue(new Error('Lote inexistente ou sem acesso'));
  mount(Page,'?generalLot=NEGADO&batchId=foreign');
  if(label==='Acompanhamento') await screen.findByRole('alert');
  else await screen.findByText('Lote indisponível neste setor');
  expect(mock.detail).not.toHaveBeenCalled();
 });
});
