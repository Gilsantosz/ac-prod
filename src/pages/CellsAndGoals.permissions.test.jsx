import { render,screen } from '@testing-library/react';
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
 getCells:async()=>[{id:'cut',name:'Corte',active:true}],getWorkstations:async()=>[{id:'saw',name:'Serra',cell_name:'Corte',active:true,metric_unit:'pieces'}],
 getEffectiveProductionGoals:async()=>[],getCellsGoalsSummary:async()=>({totalCells:1,totalMachines:1}),
 createCell:state.create,updateCell:state.update,deleteCell:state.remove,
 createWorkstation:state.create,updateWorkstation:state.update,deleteWorkstation:state.remove,
 updateProductionGoal:state.update,deleteProductionGoal:state.remove,
}));
beforeEach(()=>{state.user={id:'manager',role:'manager',permissions:{view_cells:true,manage_cells:false}};state.update.mockReset().mockResolvedValue({});state.create.mockReset();state.remove.mockReset();});
function page(){const client=new QueryClient({defaultOptions:{queries:{retry:false}}});return render(<QueryClientProvider client={client}><MemoryRouter><CellsAndGoals/></MemoryRouter></QueryClientProvider>);}
describe('Células, postos e metas em modo de consulta',()=>{
 it('disables creation, editing, deletion and active switches without blocking the data view',async()=>{
  const user=userEvent.setup();page();
  const active=await screen.findByRole('switch',{name:'Célula Corte ativa'});
  expect(active).toBeDisabled();expect(screen.getByRole('button',{name:'Nova Célula'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Novo Posto'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Editar célula Corte'})).toBeDisabled();
  expect(screen.getByRole('button',{name:'Excluir célula Corte'})).toBeDisabled();
  expect(screen.getByRole('switch',{name:'Posto Serra ativo em Corte'})).toBeDisabled();
  await user.click(active);expect(state.update).not.toHaveBeenCalled();expect(state.create).not.toHaveBeenCalled();expect(state.remove).not.toHaveBeenCalled();
 });
 it('retains a granted edit action for the same manager',async()=>{
  state.user.permissions.manage_cells=true;const user=userEvent.setup();page();
  const active=await screen.findByRole('switch',{name:'Célula Corte ativa'});expect(active).toBeEnabled();
  await user.click(active);expect(state.update).toHaveBeenCalledWith('cut',{active:false});
 });
});
