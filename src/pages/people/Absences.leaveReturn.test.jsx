import {render,screen,fireEvent,waitFor,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach,describe,it,expect,vi} from 'vitest';
import Absences from './Absences';
import {manualLeaveReturnIssue,saveManualLeaveReturn} from '@/lib/manualLeaveReturnService';
const state=vi.hoisted(()=>({data:null,refetch:null,rpc:null}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:(...args)=>state.rpc(...args)}}));
vi.mock('@/hooks/usePeopleWorkspace',()=>({usePeopleWorkspace:()=>({data:state.data,refetch:state.refetch,user:{id:'manager',role:'admin'},command:vi.fn()})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'LSM',name:'LSM',generation:1,cells:[{id:'cell',name:'Embalagem'}]})}));
vi.mock('@/components/people/peopleLazy',()=>({LazyPeopleRecordEditor:()=>null,LazyPeopleSchedulePeriodDialog:()=>null,LazyTimecardPanel:()=>null}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn(),info:vi.fn()}}));
const manual=(id,extra)=>({id,sector_id:'LSM',employee_id:id,reported_name:'Pessoa '+id,source:'manual_daily_report',source_report_date:'2026-11-02',source_edit_date:'2026-11-20',started_on:'2026-11-02',ended_on:null,
 starts_at:'2026-11-02T03:00:00Z',ends_at:null,shift:'2º Turno',cell_name:'Embalagem',type:'afastamento',status:'confirmed',revision:1,...extra});
const mount=()=>render(<MemoryRouter initialEntries={['/ausencias?from=2026-11-01&to=2026-11-30']}><Absences /></MemoryRouter>);
beforeEach(()=>{
 state.refetch=vi.fn(async()=>({}));
 state.rpc=vi.fn(async()=>({data:{id:'aberto',ended_on:'2026-12-10',revision:2,changed:true},error:null}));
 state.data={sector_id:'LSM',from:'2026-11-01',to:'2026-11-30',config:{pilot_enabled:true},permissions:{manage_hr_records:true},
  employees:[{id:'aberto',name:'Pessoa Aberta',active:true},{id:'datado',name:'Pessoa Datada',active:true},{id:'falta',name:'Pessoa Falta',active:true}],employments:[],allocations:[],schedules:[],capacity:{totals:{}},
  absences:[manual('aberto'),manual('datado',{ended_on:'2026-12-01',ends_at:'2026-12-01T03:00:00Z',status:'closed',revision:4}),manual('falta',{type:'falta',ended_on:'2026-11-03',ends_at:'2026-11-03T03:00:00Z'})]};
});

describe('retorno do afastamento do relatório manual na página Ausências',()=>{
 it('oferece a ação só para afastamento e só a quem gerencia os registros de RH',()=>{
  const {unmount}=mount();
  // A lista aparece em tabela e em cartões (celular): uma ação por afastamento em cada uma.
  const lists=screen.getAllByRole('link',{name:'Abrir relatório de origem',exact:true}).length/3;
  expect(screen.getAllByRole('button',{name:'Informar retorno'})).toHaveLength(lists);
  expect(screen.getAllByRole('button',{name:'Alterar retorno'})).toHaveLength(lists);
  // A origem continua acessível e a falta do dia não ganha "retorno".
  expect(lists).toBeGreaterThanOrEqual(1);
  unmount();
  state.data={...state.data,permissions:{manage_hr_records:false}};
  mount();
  expect(screen.queryByRole('button',{name:/retorno/i})).toBeNull();
 });

 it('grava a data com o ID e a revisão do afastamento, recarrega a página e fecha',async()=>{
  mount();
  await userEvent.click(screen.getAllByRole('button',{name:'Informar retorno'})[0]);
  const dialog=await screen.findByRole('dialog',{name:'Retorno do afastamento'});
  expect(dialog).toHaveTextContent('Pessoa Aberta');
  const save=within(dialog).getByRole('button',{name:'Salvar retorno'});
  expect(save).toBeDisabled();
  const input=within(dialog).getByLabelText('Data de retorno');
  fireEvent.change(input,{target:{value:'2026-10-30'}});
  expect(within(dialog).getByRole('alert')).toHaveTextContent('não pode ser antes do início');
  expect(save).toBeDisabled();
  fireEvent.change(input,{target:{value:'2026-12-10'}});
  expect(within(dialog).queryByRole('alert')).toBeNull();
  await userEvent.click(save);
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith('manual_report_leave_return_v1',{p_id:'aberto',p_ended_on:'2026-12-10',p_revision:1}));
  await waitFor(()=>expect(state.refetch).toHaveBeenCalledTimes(1));
  await waitFor(()=>expect(screen.queryByRole('dialog',{name:'Retorno do afastamento'})).toBeNull());
 });

 it('permite corrigir ou tirar a data já informada e mantém o diálogo aberto quando o banco recusa',async()=>{
  mount();
  await userEvent.click(screen.getAllByRole('button',{name:'Alterar retorno'})[0]);
  const dialog=await screen.findByRole('dialog',{name:'Retorno do afastamento'});
  expect(within(dialog).getByLabelText('Data de retorno')).toHaveValue('2026-12-01');
  state.rpc=vi.fn(async()=>({data:null,error:{code:'40001',message:'MANUAL_REPORT_STALE'}}));
  await userEvent.click(within(dialog).getByRole('button',{name:'Tirar a data'}));
  await waitFor(()=>expect(state.rpc).toHaveBeenCalledWith('manual_report_leave_return_v1',{p_id:'datado',p_ended_on:null,p_revision:4}));
  expect(state.refetch).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog',{name:'Retorno do afastamento'})).toBeInTheDocument();
 });
});

describe('serviço do retorno do afastamento',()=>{
 const row={id:'leave',revision:3,started_on:'2026-11-02'};
 it('valida a data antes de chamar o banco',async()=>{
  expect(manualLeaveReturnIssue(row,'')).toBe('');
  expect(manualLeaveReturnIssue(row,'2026-11-02')).toBe('');
  expect(manualLeaveReturnIssue(row,'2026-11-01')).toMatch(/antes do início/);
  expect(manualLeaveReturnIssue(row,'10/12/2026')).toMatch(/data válida/);
  const client={rpc:vi.fn()};
  await expect(saveManualLeaveReturn({row,endedOn:'2026-11-01',client})).rejects.toThrow(/antes do início/);
  expect(client.rpc).not.toHaveBeenCalled();
 });
 it('traduz as recusas do banco sem expor o código técnico',async()=>{
  const failing=(code,message)=>({rpc:vi.fn(async()=>({data:null,error:{code,message}}))});
  await expect(saveManualLeaveReturn({row,endedOn:'2026-12-01',client:failing('42501','HR_COMMAND_DENIED')})).rejects.toThrow('Seu perfil não pode alterar ausências neste setor.');
  await expect(saveManualLeaveReturn({row,endedOn:'2026-12-01',client:failing('40001','MANUAL_REPORT_STALE')})).rejects.toThrow(/alterado por outra pessoa/);
  await expect(saveManualLeaveReturn({row,endedOn:'2026-12-01',client:failing('PGRST202','Could not find the function')})).rejects.toThrow(/ainda não está disponível/);
  await expect(saveManualLeaveReturn({row,endedOn:'2026-12-01',client:failing('XX000','detalhe interno')})).rejects.toThrow('Não foi possível salvar o retorno. Tente de novo.');
  const ok={rpc:vi.fn(async()=>({data:{id:'leave',ended_on:null,revision:4,changed:true},error:null}))};
  await expect(saveManualLeaveReturn({row,endedOn:'',client:ok})).resolves.toMatchObject({revision:4});
  expect(ok.rpc).toHaveBeenCalledWith('manual_report_leave_return_v1',{p_id:'leave',p_ended_on:null,p_revision:3});
 });
});
