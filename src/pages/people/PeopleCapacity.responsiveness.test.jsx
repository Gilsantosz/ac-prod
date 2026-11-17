import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const state=vi.hoisted(()=>({data:null,scope:null,worker:null,reports:vi.fn()}));
vi.mock('@/components/people/MachineCapacityPanel', () => ({ default: () => null }));
vi.mock('@/hooks/usePeopleCapacityResources',()=>({usePeopleCapacityResources:()=>({rows:[]})}));
vi.mock('@/components/people/PeopleProductionEvidence',()=>({default:()=>null}));
vi.mock('@/hooks/usePeopleWorkspace',()=>({usePeopleWorkspace:()=>({data:state.data,scope:state.scope,user:{id:'actor',permission_version:1},isFetching:false})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>state.scope}));
vi.mock('@/components/people/PeopleTeamProductionGuide',()=>({default:()=>null}));
vi.mock('@/components/people/peopleLazy',()=>({LazyPeopleRecordEditor:()=>null,LazyPeopleLsmSourcePanel:()=>null,LazyPeopleIndustrialPlanningPanel:()=>null}));
vi.mock('@/lib/peopleCapacityReport',()=>({createPeopleCapacityReport:state.reports}));
vi.mock('@/components/reports/ExportReportMenu',()=>({default:()=> <button>Exportar</button>}));
import PeopleCapacity from './PeopleCapacity';

const workers=[];
beforeEach(()=>{
  workers.length=0;state.reports.mockReset();
  state.scope={id:'sector',generation:1,accountId:'actor',cells:[]};
  state.data={sector_id:'sector',workspace_scope:state.scope,permissions:{view_capacity:true},config:{},employees:[],capacity_models:[],scenarios:[]};
  vi.stubGlobal('Worker',class{
    constructor(){workers.push(this);}
    postMessage(message){this.message=message;}
    terminate(){}
    reply(result){this.onmessage({data:{id:this.message.id,result}});}
  });
});
afterEach(()=>vi.unstubAllGlobals());

it('tabs, pagination and a distribution dialog reuse completed calculations without rebuilding exports',async()=>{
  const capacityRows=Array.from({length:1000},(_,i)=>({id:`row-${i}`,date:'2026-10-01',cell:'Corte',shift:'1º Turno',unit:'sheets',goal:100,goal_distribution:'equal',person_goals:[{employee_id:'person',name:'Pessoa',goal:100}],coverage_complete:true}));
  const user=userEvent.setup();
  render(<MemoryRouter initialEntries={['/capacidade-pessoas?from=2026-10-01&to=2026-10-31&tab=coverage']}><PeopleCapacity/></MemoryRouter>);
  expect(workers).toHaveLength(1);
  act(()=>workers[0].reply({operationalRows:[],team:[],impact:null,capacity:{rows:capacityRows,totals:{},issues:[]}}));
  const coverage=screen.getByRole('heading',{name:'Capacidade por célula e turno'}).closest('section');
  await user.click(within(coverage).getByRole('button',{name:'Próxima página'}));
  await user.click(screen.getByRole('tab',{name:'Modelos de capacidade'}));
  await user.click(screen.getByRole('tab',{name:'Capacidade'}));
  const freshCoverage=screen.getByRole('heading',{name:'Capacidade por célula e turno'}).closest('section');
  await user.click(within(freshCoverage).getAllByRole('button',{name:'Ver metas por pessoa'})[0]);
  expect(await screen.findByRole('dialog')).toBeInTheDocument();
  await user.click(within(screen.getByRole('dialog')).getByRole('button',{name:'Fechar',exact:true}));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(workers).toHaveLength(1);
  expect(state.reports).not.toHaveBeenCalled();
});
