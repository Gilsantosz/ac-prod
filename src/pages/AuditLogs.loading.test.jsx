import {beforeEach,describe,it,expect,vi} from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import SystemLogs from './SystemLogs';
import IntegrityLogs from './IntegrityLogs';
const mocks=vi.hoisted(()=>({system:vi.fn(),integrity:vi.fn(),details:vi.fn(),workspace:{context:{id:'LSM',generation:1}}}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'admin',role:'admin'}})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>mocks.workspace}));
vi.mock('@/lib/auditLogPageService',()=>({readSystemLogsPage:mocks.system,readIntegrityLogsPage:mocks.integrity,readSystemLogDetails:mocks.details,SYSTEM_LOG_PAGE_SIZE:50,INTEGRITY_LOG_PAGE_SIZE:100}));
vi.mock('@/lib/reports/auditReportData',()=>({fetchSystemAuditReportRows:vi.fn(),fetchIntegrityAuditReportRows:vi.fn()}));
vi.mock('@/components/reports/ExportReportMenu',()=>({default:({disabled})=><button disabled={disabled}>Exportar logs</button>}));
const row={id:'event',created_at:'2026-10-25T12:00:00Z',user_name:'Pessoa sintética',action:'lot_update',entity:'Lote',success:true};
const integrityRow={id:'reading',created_at:row.created_at,lot_code:'SYNTH-15944',piece_code:'SYNTH-PIECE',result_status:'approved'};
beforeEach(()=>{mocks.workspace.context={id:'LSM',generation:1};mocks.system.mockReset().mockResolvedValue({rows:[row],hasMore:true});mocks.integrity.mockReset().mockResolvedValue({rows:[integrityRow],hasMore:true});mocks.details.mockReset().mockResolvedValue({id:row.id,metadata:{test:'Detalhe carregado sob demanda'}});});
function setup(Component){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});const tree=()=> <QueryClientProvider client={client}><MemoryRouter><Component/></MemoryRouter></QueryClientProvider>;const view=render(tree());return {user:userEvent.setup(),rerender:()=>view.rerender(tree())};}
describe('logs respondem com páginas delimitadas e erros visíveis',()=>{
 it.each([[SystemLogs,'system','Usuário','Nenhum log encontrado',6],[IntegrityLogs,'integrity','Validação','Nenhuma leitura de coleta encontrada com esses filtros.',10]])('preserva colunas e diferencia o resultado vazio de um erro',async(Component,key,column,message,colspan)=>{
  mocks[key].mockResolvedValue({rows:[],hasMore:false});setup(Component);
  const status=await screen.findByText(message);
  expect(status.closest('td')).toHaveAttribute('colspan',String(colspan));
  expect(screen.getByRole('columnheader',{name:column,exact:true})).toBeVisible();
  expect(screen.getByRole('table').querySelectorAll('tbody tr')).toHaveLength(1);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
 });
 it('does not present a failed audit read as an empty history and recovers on an explicit retry',async()=>{
  mocks.system.mockRejectedValueOnce(new Error('Falha sintética de leitura'));const {user}=setup(SystemLogs);
  expect(await screen.findByRole('alert')).toHaveTextContent('Falha sintética de leitura');
  expect(screen.queryByText('Nenhum log encontrado')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Tentar carregar logs novamente'}));
  expect(await screen.findByText('Pessoa sintética')).toBeVisible();expect(mocks.system).toHaveBeenCalledTimes(2);
 });
 it('debounces search, paginates and fetches metadata only when a row is opened',async()=>{
  const batch=Array.from({length:50},(_,i)=>i===0 ? row : {...row,id:`event-${i}`,user_name:`Pessoa da lista ${i+1}`});
  mocks.system.mockResolvedValue({rows:batch,hasMore:true});
  const {user}=setup(SystemLogs);await screen.findByText('Pessoa sintética');expect(mocks.details).not.toHaveBeenCalled();
  await user.click(screen.getByText('Pessoa sintética'));
  await user.click(await screen.findByText('Dados da operação'));
  expect(await screen.findByText(/Detalhe carregado sob demanda/)).toBeVisible();expect(mocks.details).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Próxima',exact:true}));
  expect(await screen.findByText('Pessoa da lista 11')).toBeVisible();
  expect(mocks.system).toHaveBeenCalledTimes(1);
  await user.click(screen.getByRole('button',{name:'Página 6',exact:true}));
  await waitFor(()=>expect(mocks.system).toHaveBeenLastCalledWith(expect.objectContaining({page:1})));
  const before=mocks.system.mock.calls.length;await user.type(screen.getByLabelText('Buscar logs por usuário ou ID'),'15944');
  await waitFor(()=>expect(mocks.system).toHaveBeenLastCalledWith(expect.objectContaining({search:'15944',page:0})));
  expect(mocks.system.mock.calls.length-before).toBeLessThanOrEqual(2);
 });
 it('shows integrity read errors and distinguishes collection history from CSV history',async()=>{
  const batch=Array.from({length:100},(_,i)=>i===0 ? integrityRow : {...integrityRow,id:`reading-${i}`,lot_code:`Lote de teste ${i+1}`});
  mocks.integrity.mockResolvedValue({rows:batch,hasMore:true}).mockRejectedValueOnce(new Error('Falha nas leituras'));const {user}=setup(IntegrityLogs);
  expect(await screen.findByRole('alert')).toHaveTextContent('Falha nas leituras');
  expect(screen.queryByText('Nenhuma leitura de coleta encontrada com esses filtros.')).toBeNull();
  expect(screen.getByRole('link',{name:'Consultar histórico dos lotes'})).toHaveAttribute('href','/consulta-pedidos');
  await user.click(screen.getByRole('button',{name:'Tentar carregar leituras novamente'}));
  expect(await screen.findByText('SYNTH-15944')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Próximas leituras'}));
  expect(await screen.findByText('Lote de teste 11')).toBeVisible();
  await user.click(screen.getByRole('button',{name:'Página 11',exact:true}));
  await waitFor(()=>expect(mocks.integrity).toHaveBeenLastCalledWith(expect.objectContaining({page:1})));
 });
 it('offers the latest authorized records when a date filter is empty and never carries a sector response into another',async()=>{
  mocks.integrity.mockResolvedValue({rows:[],hasMore:false});const {user,rerender}=setup(IntegrityLogs);
  await user.click(await screen.findByRole('button',{name:'Ver últimos registros disponíveis'}));
  await waitFor(()=>expect(mocks.integrity).toHaveBeenLastCalledWith(expect.objectContaining({dateFrom:'',dateTo:'',page:0})));
  mocks.integrity.mockResolvedValue({rows:[integrityRow],hasMore:false});mocks.workspace.context={id:'CS',generation:2};rerender();
  await screen.findByText('SYNTH-15944');
  mocks.integrity.mockReturnValue(new Promise(()=>{}));mocks.workspace.context={id:'OTHER',generation:3};rerender();
  expect(screen.queryByText('SYNTH-15944')).toBeNull();
 });
});
