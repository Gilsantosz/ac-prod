import {it,expect,vi,beforeEach} from 'vitest';
import {render,screen,fireEvent,waitFor,cleanup} from '@testing-library/react';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import AnnualProductionHistoryPanel from './AnnualProductionHistoryPanel';
const m=vi.hoisted(()=>({fetch:vi.fn(),scope:{id:'s',generation:1},user:{id:'a',role:'admin',name:'Admin'}}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:m.user})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>m.scope}));
vi.mock('@/lib/annualProductionHistory',()=>({fetchAnnualProductionHistory:m.fetch,annualProductionRows:p=>p?.rows||[],annualProductionReport:p=>({id:'annual',tables:[{rows:p.rows}]})}));
vi.mock('@/components/reports/ExportReportMenu',()=>({default:({disabled})=><button disabled={disabled}>Exportar relatório anual</button>}));
const data=year=>({year,rows:[{month:year+'-02',cell:'Corte',unit:'sheets',unit_label:'chapas',quantity:40,unmeasured_pieces:0,source:'CSV oficial'}],warnings:[],archived_rows:0,consolidated_at:null});
const mount=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><AnnualProductionHistoryPanel/></QueryClientProvider>);
beforeEach(()=>{cleanup();m.fetch.mockReset().mockImplementation(async year=>data(year));m.user={id:'a',role:'admin',name:'Admin'};});
const expand=()=>{const details=screen.getByText('Histórico anual preservado').closest('details');details.open=true;fireEvent(details,new Event('toggle'));};
it('não faz consultas com o painel fechado; o ano muda as linhas e a consulta real',async()=>{
 mount();expect(m.fetch).not.toHaveBeenCalled();expand();await screen.findByText('40');
 fireEvent.change(screen.getByLabelText('Ano do histórico preservado'),{target:{value:'2024'}});
 await waitFor(()=>expect(m.fetch).toHaveBeenCalledWith(2024,expect.any(Object)));await screen.findByText('2024-02');
 expect(screen.getByText('Exportar relatório anual')).not.toBeDisabled();
});
it('erro de consulta não aparece como produção zero e bloqueia exportação',async()=>{
 m.fetch.mockRejectedValue(Error('base indisponível'));mount();expand();await screen.findByRole('alert');
 expect(screen.getByText('Exportar relatório anual')).toBeDisabled();expect(screen.queryByText('Nenhuma produção confirmada para este ano e setor.')).not.toBeInTheDocument();
});
it('administrador consolida no servidor; perfil de leitura não recebe esse controle',async()=>{
 mount();expand();await screen.findByText('40');fireEvent.click(screen.getByText('Consolidar ano'));
 await waitFor(()=>expect(m.fetch).toHaveBeenCalledWith(new Date().getFullYear(),{consolidate:true}));cleanup();
 m.user={id:'r',role:'operator'};mount();expand();await screen.findByText('40');expect(screen.queryByText('Consolidar ano')).not.toBeInTheDocument();
});
