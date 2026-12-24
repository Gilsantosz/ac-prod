import { act,render,screen,waitFor,within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import CellsAndGoals from './CellsAndGoals';
const state=vi.hoisted(()=>({user:null,update:vi.fn(),create:vi.fn(),remove:vi.fn()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/components/people/PeopleCoverageSummary',()=>({default:()=>null}));
vi.mock('@/components/daily/DailyGoalEditor',()=>({default:()=>null}));
vi.mock('@/components/monthlygoals/MonthlyGoalsManager',()=>({default:()=>null}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{from:()=>({select:()=>({order:async()=>({data:[],error:null})})}),channel:()=>({on(){return this;},subscribe(){return this;}}),removeChannel:vi.fn()}}));
vi.mock('@/lib/cellsGoalsService',()=>({
 getCells:async()=>[{id:'cut',name:'Corte',active:true,hoursShift1:8,hoursShift2:8,hoursShift3:8}],getWorkstations:async()=>[{id:'saw',name:'Serra',cell_name:'Corte',active:true,metric_unit:'pieces'}],
 getEffectiveProductionGoals:async()=>[],getCellsGoalsSummary:async()=>({totalCells:1,totalMachines:1}),
 createCell:state.create,updateCell:state.update,deleteCell:state.remove,
 createWorkstation:state.create,updateWorkstation:state.update,deleteWorkstation:state.remove,
 updateProductionGoal:state.update,deleteProductionGoal:state.remove,
}));
beforeEach(()=>{state.user={id:'manager',role:'manager',permissions:{view_cells:true,manage_cells:false}};state.update.mockReset().mockResolvedValue({});state.create.mockReset();state.remove.mockReset();});
function page(client=new QueryClient({defaultOptions:{queries:{retry:false}}})){return render(<QueryClientProvider client={client}><MemoryRouter><CellsAndGoals/></MemoryRouter></QueryClientProvider>);}
describe('Células, postos e metas em modo de consulta',()=>{
 it('disables creation, editing, deletion and active switches without blocking the data view',async()=>{
  const user=userEvent.setup();page();
  await user.click(await screen.findByLabelText('Ações da célula Corte'));
  const active=screen.getByRole('switch',{name:'Célula Corte ativa'});
  expect(active).toBeDisabled();expect(screen.getByRole('button',{name:'Nova Célula'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Nova máquina/posto'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Editar célula Corte'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Excluir célula Corte'})).toBeDisabled();
  expect(screen.getByRole('switch',{name:'Máquina Serra ativa em Corte'})).toBeDisabled();
  await user.click(active);expect(state.update).not.toHaveBeenCalled();expect(state.create).not.toHaveBeenCalled();expect(state.remove).not.toHaveBeenCalled();
 });
 it('retains a granted edit action for the same manager',async()=>{
  state.user.permissions.manage_cells=true;const user=userEvent.setup();page();
  await user.click(await screen.findByLabelText('Ações da célula Corte'));
  const active=screen.getByRole('switch',{name:'Célula Corte ativa'});expect(active).toBeEnabled();
  await user.click(active);expect(state.update).toHaveBeenCalledWith('cut',{active:false});
 });
});

it('keeps filtered list rows, three shifts, details and read-only permissions when changing views',async()=>{
 const user=userEvent.setup();page();await user.click(await screen.findByLabelText('Ações da célula Corte'));
 await user.type(screen.getByRole('textbox',{name:'Pesquisar células'}),'Corte');
 await user.click(screen.getByRole('button',{name:'Lista',exact:true}));
 const list=screen.getByRole('region',{name:'Lista de células'});
 expect(within(list).getAllByText('8h')).toHaveLength(3);
 expect(within(list).getByRole('button',{name:'Editar célula Corte'})).toBeDisabled();
 expect(within(list).getByRole('switch',{name:'Célula Corte ativa'})).toBeDisabled();
 await user.click(within(list).getByRole('button',{name:'Detalhes de Corte'}));
 expect(screen.getByRole('dialog')).toHaveTextContent('Detalhes de Corte');
 expect(screen.getByRole('dialog')).toHaveTextContent('1 postos');
});
it('retains authorized mutations in the list view',async()=>{
 state.user.permissions.manage_cells=true;const user=userEvent.setup();page();await user.click(await screen.findByLabelText('Ações da célula Corte'));
 await user.click(screen.getByRole('button',{name:'Lista',exact:true}));
 await user.click(screen.getByRole('switch',{name:'Célula Corte ativa'}));
 expect(state.update).toHaveBeenCalledWith('cut',{active:false});
});

it('expires cached people, resources and sector options only after each cell or workstation mutation is confirmed',async()=>{
 state.user.permissions.manage_cells=true;
 const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
 const keys=[['people-workspace','sector'],['people-resources','sector','manager','2026-11-01','2026-11-02'],['sector-options','manager']];
 const seed=()=>keys.forEach(key=>client.setQueryData(key,{revision:1}));
 const expectFresh=()=>keys.forEach(key=>expect(client.getQueryState(key).isInvalidated).toBe(false));
 const expectExpired=()=>keys.forEach(key=>expect(client.getQueryState(key).isInvalidated).toBe(true));
 let confirm;
 state.update.mockImplementation(()=>new Promise(resolve=>{confirm=resolve;}));
 seed();client.setQueryData(['production','dashboard'],{produced:120});
 const user=userEvent.setup();page(client);
 await user.click(await screen.findByLabelText('Ações da célula Corte'));
 await user.click(screen.getByRole('switch',{name:'Célula Corte ativa'}));
 expect(state.update).toHaveBeenLastCalledWith('cut',{active:false});expectFresh();
 await act(async()=>confirm({}));
 await waitFor(expectExpired);
 seed();expectFresh();
 await user.click(screen.getByRole('switch',{name:'Máquina Serra ativa em Corte'}));
 expect(state.update).toHaveBeenLastCalledWith('saw',expect.objectContaining({name:'Serra',cell_name:'Corte',active:false}));expectFresh();
 await act(async()=>confirm({}));
 await waitFor(expectExpired);
 expect(client.getQueryState(['production','dashboard']).isInvalidated).toBe(false);
 expect(client.getQueryData(['production','dashboard'])).toEqual({produced:120});
});
