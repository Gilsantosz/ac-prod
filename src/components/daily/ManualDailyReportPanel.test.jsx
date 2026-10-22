import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { newDailyReport, REPORT_SHIFTS } from '@/lib/manualDailyReport';
const mocks=vi.hoisted(()=>({command:vi.fn(),toast:{success:vi.fn(),error:vi.fn(),info:vi.fn()},write:true}));
vi.mock('@/lib/manualDailyReportService',()=>({manualReportCommand:mocks.command,reportRequestId:()=>crypto.randomUUID()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'actor',name:'Gil',permission_version:'v1'}})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'lsm',name:'LSM',accountId:'actor',generation:1})}));
vi.mock('sonner',()=>({toast:mocks.toast}));
vi.mock('@/components/reports/ExportReportMenu',()=>({default:()=>null}));
import Panel from './ManualDailyReportPanel';
import Section from './ManualDailyReportSection';
const cells=[{id:'corte',name:'Corte'},{id:'emb',name:'Embalagem'}];
const people=[{employee_id:'ana',operator_id:'op-ana',name:'Ana Souza',registration:'500001',cell_name:'Embalagem',cells:['Embalagem'],shift:'1º Turno'},{employee_id:'bruno',operator_id:'op-bruno',name:'Bruno Lima',registration:'500002',cell_name:'Embalagem',cells:['Embalagem'],shift:'1º Turno'}];
function renderPanel(Component=Panel) {
 const query=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
 return render(<MemoryRouter><QueryClientProvider client={query}><Component date="2026-10-21" onDateChange={vi.fn()} goalsReady={false}/></QueryClientProvider></MemoryRouter>);
}
beforeEach(()=>{
 localStorage.clear(); mocks.write=true;
 mocks.command.mockReset();
 mocks.command.mockImplementation(async args=>({sector_id:'lsm',date:args.date,revision:args.report?args.expectedRevision+1:0,report:args.report||null,can_write:mocks.write,cells,people,leaves:[],preferences:{}}));
});
describe('manual production report interactions',()=>{
 it('does not request or load the form until expanded and keeps edits when collapsed',async()=>{
  renderPanel(Section);
  expect(mocks.command).not.toHaveBeenCalled();
  const toggle=screen.getByRole('button',{name:'Relatar produção manual'});
  fireEvent.click(toggle);
  const supervisor=await screen.findByLabelText('Supervisor do relatório manual');
  fireEvent.change(supervisor,{target:{value:'Gil Santos'}});
  fireEvent.click(toggle); expect(toggle).toHaveAttribute('aria-expanded','false');
  fireEvent.click(toggle); expect(screen.getByLabelText('Supervisor do relatório manual')).toHaveValue('Gil Santos');
 });
 it('selects two people, preserves individual reasons, and saves both together',async()=>{
  renderPanel(); await screen.findByLabelText('Buscar colaborador para absenteísmo');
  fireEvent.click(screen.getByRole('checkbox',{name:'Ana Souza'}));
  fireEvent.click(screen.getByRole('checkbox',{name:'Bruno Lima'}));
  fireEvent.click(screen.getByRole('button',{name:'Adicionar selecionados (2)'}));
  fireEvent.change(screen.getByLabelText('Justificativa de Ana Souza'),{target:{value:'Imprevisto familiar'}});
  fireEvent.change(screen.getByLabelText('Justificativa de Bruno Lima'),{target:{value:'Saída antecipada'}});
  fireEvent.change(screen.getByLabelText('Tipo de ausência de Bruno Lima'),{target:{value:'parcial'}});
  fireEvent.change(screen.getByLabelText('Horas de falta parcial de Bruno Lima'),{target:{value:'2'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([a])=>a.report)).toBe(true));
  const saved=mocks.command.mock.calls.find(([a])=>a.report)[0].report;
  expect(saved.absences.map(a=>[a.name,a.reason])).toEqual([['Ana Souza','Imprevisto familiar'],['Bruno Lima','Saída antecipada']]);
  expect(saved.absences[1]).toMatchObject({type:'parcial',hours:'2'});
 });
 it('retries the same command after an uncertain network response',async()=>{
  const original=mocks.command.getMockImplementation(); let failed=false;
  mocks.command.mockImplementation(async args=>{if(args.report&&!failed){failed=true;throw new Error('Rede indisponível');}return original(args);});
  renderPanel(); const field=await screen.findByLabelText('Peças embaladas · 1º Turno');
  fireEvent.change(field,{target:{value:'50'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.toast.error).toHaveBeenCalledWith('Rede indisponível'));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Salvar / atualizar relatório'})).not.toBeDisabled());
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([a])=>a.report)).toHaveLength(2));
  const calls=mocks.command.mock.calls.filter(([a])=>a.report).map(([a])=>a);
  expect(calls[0].requestId).toBe(calls[1].requestId); expect(calls[0].expectedRevision).toBe(calls[1].expectedRevision);
 });
 it('calculates packaging shifts while preserving a cleared input',async()=>{
  renderPanel(); await screen.findByLabelText('Peças embaladas · Total');
  fireEvent.change(screen.getByLabelText('Peças embaladas · Total'),{target:{value:'300'}});
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  expect(screen.getByLabelText('Peças embaladas · 2º Turno')).toHaveValue(220);
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:''}});
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(null);
  expect(screen.getByLabelText('Peças embaladas · Total')).toHaveValue(220);
 });
 it('carries an ongoing leave into a new date and permits an individual return',async()=>{
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),leaves:[{id:'leave',name:'Ana Souza',cell_name:'Corte',shift:REPORT_SHIFTS[0],type:'afastamento',reason:'Afastamento informado',started_on:'2026-10-20',ended_on:null,revision:1}]}));
  renderPanel(); const fieldset=await screen.findByRole('group',{name:'Ausência de Ana Souza'});
  expect(within(fieldset).getByLabelText('Justificativa de Ana Souza')).toHaveValue('Afastamento informado');
  fireEvent.click(within(fieldset).getByRole('button',{name:'Encerrar afastamento nesta data'}));
  expect(screen.getByLabelText('Retorno de Ana Souza')).toHaveValue('2026-10-21');
 });
 it('shows a read-only report to viewers',async()=>{
  mocks.write=false; renderPanel(); await screen.findByText('Consulta do relatório. Seu perfil não permite registrar produção manual.');
  expect(screen.queryByRole('button',{name:'Salvar / atualizar relatório'})).not.toBeInTheDocument();
  expect(screen.getByLabelText('Supervisor do relatório manual')).toBeDisabled();
  expect(screen.getByRole('button',{name:'Gerar relatório'})).not.toBeDisabled();
 });
 it('uses cell and shift assignments and clears selections after a filter change',async()=>{
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),people:[...people,{employee_id:'carla',name:'Carla Reis',registration:'500003',cell_name:'Corte',cells:['Corte'],shift:'2º Turno'}]}));
  renderPanel(); await screen.findByRole('checkbox',{name:'Ana Souza'});
  fireEvent.click(screen.getByRole('checkbox',{name:'Ana Souza'}));
  fireEvent.change(screen.getByLabelText('Célula das ausências'),{target:{value:'Corte'}});
  expect(screen.queryByRole('checkbox',{name:'Ana Souza'})).not.toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Adicionar selecionados (0)'})).toBeDisabled();
  expect(screen.queryByRole('checkbox',{name:'Carla Reis'})).not.toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Turno do relatório manual'),{target:{value:'2º Turno'}});
  await screen.findByRole('checkbox',{name:'Carla Reis'});
  fireEvent.change(screen.getByLabelText('Buscar colaborador para absenteísmo'),{target:{value:'500003'}});
  fireEvent.click(screen.getByRole('checkbox',{name:'Carla Reis'}));
  fireEvent.click(screen.getByRole('button',{name:'Adicionar selecionados (1)'}));
  const group=screen.getByRole('group',{name:'Ausência de Carla Reis'});
  expect(within(group).getByLabelText('Célula de Carla Reis')).toHaveValue('Corte');
  expect(within(group).getByLabelText('Turno de Carla Reis')).toHaveValue('2º Turno');
 });
});
