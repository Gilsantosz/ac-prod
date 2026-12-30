import {render,screen,fireEvent,within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {MemoryRouter} from 'react-router-dom';
import {beforeEach,describe,it,expect,vi} from 'vitest';
import Absences, { absencePreset } from './Absences';
const state=vi.hoisted(()=>({calls:[],data:null}));
vi.mock('@/hooks/usePeopleWorkspace',()=>({usePeopleWorkspace:options=>{state.calls.push(options);return {data:state.data,refetch:vi.fn(),user:{id:'manager',role:'admin'},command:vi.fn()};}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'LSM',name:'LSM',generation:1,cells:[{id:'cell',name:'Corte'}]})}));
vi.mock('@/components/people/peopleLazy',()=>({LazyPeopleRecordEditor:({record,preset,onClose})=><section role="dialog" aria-label="Editor de ausência"><span>{record?.id||'new'}</span><output aria-label="Pré-preenchido">{JSON.stringify(preset||{})}</output><button onClick={onClose}>Cancelar</button></section>}));
const mount=path=>render(<MemoryRouter initialEntries={[path||'/ausencias?from=2026-11-01&to=2026-11-30']}><Absences /></MemoryRouter>);
beforeEach(()=>{state.calls=[];state.data={sector_id:'LSM',from:'2026-11-01',to:'2026-11-30',config:{pilot_enabled:true},permissions:{manage_hr_records:true},employees:[{id:'ana',name:'Ana',active:true},{id:'bruno',name:'Bruno',active:true}],employments:[{id:'job',employee_id:'ana'}],allocations:[],schedules:[],capacity:{totals:{absence_hours:4,scheduled_hours:8}},absences:[{id:'hr-1',employee_id:'ana',employment_id:'job',starts_at:'2026-11-03T09:00:00Z',ends_at:'2026-11-03T13:00:00Z',type:'falta_parcial',status:'confirmed',revision:2},{id:'manual-1',sector_id:'LSM',employee_id:'bruno',reported_name:'Bruno',source:'manual_daily_report',source_report_date:'2026-11-02',source_edit_date:'2026-11-04',started_on:'2026-11-02',ended_on:'2026-11-03',starts_at:'2026-11-02T03:00:00Z',ends_at:'2026-11-03T03:00:00Z',shift:'1º Turno',cell_name:'Corte',type:'falta',status:'confirmed',revision:3}]};});
describe('absence reference layout preserves authorized facts',()=>{
 it('vindo da Capacidade, abre o registro com a pessoa do operador, o dia e o tipo',async()=>{
  state.data.employees[0].operator_id='op-ana';
  mount('/ausencias?from=2026-11-01&to=2026-11-30&novo=ausencia&operator=op-ana&dia=2026-11-10&tipo=falta');
  const preset=JSON.parse((await screen.findByLabelText('Pré-preenchido')).textContent);
  expect(preset).toEqual({employment_id:'job',type:'falta',starts_at:'2026-11-10T00:00',ends_at:'2026-11-11T00:00'});
 });
 it('vindo da Capacidade com alguém fora da equipe, avisa e não abre um cadastro vazio',async()=>{
  const user=userEvent.setup();
  mount('/ausencias?from=2026-11-01&to=2026-11-30&novo=ausencia&operator=op-outro&dia=2026-11-10&tipo=falta');
  expect(await screen.findByText('Essa pessoa não está na equipe que você acompanha aqui')).toBeInTheDocument();
  expect(screen.queryByRole('dialog',{name:'Editor de ausência'})).not.toBeInTheDocument();
  await user.click(screen.getByRole('button',{name:'Ver todas as ausências da equipe'}));
  expect(screen.queryByText('Essa pessoa não está na equipe que você acompanha aqui')).not.toBeInTheDocument();
 });
 it('o pré-preenchimento ignora tipo e dia inválidos e deixa o afastamento sem fim',()=>{
  expect(absencePreset({day:'2026-12-31',type:'afastamento'})).toEqual({type:'afastamento',starts_at:'2026-12-31T00:00'});
  expect(absencePreset({day:'2026-12-31',type:'ferias'})).toEqual({starts_at:'2026-12-31T00:00',ends_at:'2027-01-01T00:00'});
  expect(absencePreset({day:'31/12',type:'falta'})).toEqual({type:'falta'});
 });
 it('shows a time bank absence with its own name, hours and filter',async()=>{
  const user=userEvent.setup(),[base]=state.data.absences;
  state.data.absences=[{...base,id:'bank-1',type:'falta',status:'confirmed',time_bank_minutes:480}];
  mount();
  expect(screen.getAllByText('Banco de horas',{selector:'.people-absence-type'})[0]).toHaveAttribute('data-kind','banco_horas');
  expect(screen.getAllByText('8:00 h do banco · turno inteiro')[0]).toBeInTheDocument();
  const filter=screen.getByRole('group',{name:'Filtrar por tipo'});
  expect(within(filter).getByRole('button',{name:/^Faltas ?\d/})).toHaveTextContent('Faltas0');
  await user.click(within(filter).getByRole('button',{name:/Banco de horas/}));
  expect(screen.getAllByText('8:00 h do banco · turno inteiro')[0]).toBeInTheDocument();
 });
 it('renders numeric hours and the computed percentage in the indicator cards',()=>{
  state.data.schedules=['ana','bruno'].map(employee_id=>({id:employee_id,employee_id,cell_name:'Corte',shift:'1º Turno',work_date:'2026-11-03',starts_at:'2026-11-03T09:00:00Z',ends_at:'2026-11-03T17:00:00Z',break_minutes:0}));
  mount();
  expect(screen.getByText('Taxa de absenteísmo').closest('.people-kpi').querySelector('strong')).toHaveTextContent('25%');
  expect(screen.getByText('Horas de faltas', { selector: '.people-kpi-label' }).closest('.people-kpi').querySelector('strong')).toHaveTextContent('4h');
 });
 it('loads indicators by default and can suspend hour calculation without a write',()=>{
  mount();expect(state.calls.at(-1).capacity).toBe(true);
  expect(screen.getByText('Indicadores de absenteísmo')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('switch',{name:'Calcular impacto em horas'}));
  expect(state.calls.at(-1).capacity).toBe(false);
  expect(screen.getByRole('switch')).toHaveAttribute('aria-checked','false');
  for(const link of screen.getAllByRole('link',{name:'Relatório manual',exact:true})){
   expect(link).toHaveAttribute('href',expect.stringContaining('date=2026-11-04'));
   expect(link).toHaveAttribute('href',expect.stringContaining('sector=LSM'));
  }
 });
 it('keeps the table, hour summary and rate aligned when searching a registration',()=>{
  state.data.employees[0].corporate_id='00123';
  state.data.schedules=[{id:'shift',employee_id:'ana',employment_id:'job',cell_name:'Corte',shift:'1º Turno',work_date:'2026-11-03',starts_at:'2026-11-03T09:00:00Z',ends_at:'2026-11-03T17:00:00Z',break_minutes:0}];
  mount('/ausencias?from=2026-11-03&to=2026-11-03&absence=hr-1');
  fireEvent.change(screen.getByLabelText('Buscar colaborador'),{target:{value:'00123'}});
  expect(screen.getByRole('region',{name:'Ausência selecionada'})).toHaveTextContent('Ana');
  expect(screen.getByText('Taxa de absenteísmo').closest('.people-kpi')).toHaveTextContent('50%');
  expect(screen.getByText('Horas de faltas',{selector:'.people-kpi-label'}).closest('.people-kpi').querySelector('strong')).toHaveTextContent('4h');
 });
 it('shows an after-midnight absence and its hours under the night shift work date',()=>{
  state.data.absences=[{...state.data.absences[0],starts_at:'2026-11-03T04:00:00Z',ends_at:'2026-11-03T06:00:00Z'}];
  state.data.schedules=[{id:'night',employee_id:'ana',employment_id:'job',cell_name:'Corte',shift:'3º Turno',work_date:'2026-11-02',starts_at:'2026-11-03T00:00:00Z',ends_at:'2026-11-03T08:00:00Z',break_minutes:0}];
  mount('/ausencias?from=2026-11-02&to=2026-11-02&shift=3%C2%BA+Turno&absence=hr-1');
  expect(screen.getByRole('region',{name:'Ausência selecionada'})).toHaveTextContent('Ana');
  expect(screen.getByText('Taxa de absenteísmo').closest('.people-kpi')).toHaveTextContent('25%');
  expect(screen.getByText('Horas de faltas',{selector:'.people-kpi-label'}).closest('.people-kpi')).toHaveTextContent('2h');
 });
 it('opens manual-origin metadata in a portal without changing the original origin link',async()=>{
  mount();
  await userEvent.click(screen.getAllByRole('button',{name:'Mais informações de Bruno',exact:true})[0]);
  const info=await screen.findByRole('dialog',{name:'Informações de Bruno',exact:true});
  expect(info.closest('.people-panel')).toBeNull();
  expect(info).toHaveAttribute('data-ui-layer','popup');
  expect(info).toHaveTextContent('Relatório manual · Revisão 3');
  expect(info).toHaveTextContent('Corte · 1º Turno');
  expect(screen.getAllByRole('link',{name:'Abrir relatório de origem',exact:true})[0]).toHaveAttribute('href',expect.stringContaining('date=2026-11-04'));
 });
 it('resolves only a selected absence present in the current authorized dataset',()=>{
  mount('/ausencias?from=2026-11-01&to=2026-11-30&absence=hr-1');
  expect(screen.getByRole('region',{name:'Ausência selecionada'})).toHaveTextContent('Ana');
  fireEvent.click(screen.getByRole('button',{name:'Editar registro selecionado'}));
  expect(screen.getByRole('dialog',{name:'Editor de ausência'})).toHaveTextContent('hr-1');
 });
 it('does not fetch or expose an unknown linked ID',()=>{
  mount('/ausencias?from=2026-11-01&to=2026-11-30&absence=foreign-id');
  expect(screen.getByRole('region',{name:'Ausência selecionada'})).toHaveTextContent('não está disponível neste recorte autorizado');
  expect(screen.queryByRole('button',{name:'Editar registro selecionado'})).not.toBeInTheDocument();
  expect(state.calls.every(options=>!Object.hasOwn(options,'absence'))).toBe(true);
 });
 it('filters the records by type, draws the period calendar and opens the editor from the header',async()=>{
  mount('/ausencias?from=2026-11-01&to=2026-11-30');
  const records=screen.getByText('Registros de ausência').closest('.people-panel');
  fireEvent.click(screen.getByRole('button',{name:/^Faltas parciais/}));
  expect(records).toHaveTextContent('Ana');
  expect(records).not.toHaveTextContent('Bruno');
  fireEvent.click(screen.getByRole('button',{name:/^Todos/}));
  expect(records).toHaveTextContent('Bruno');
  const calendar=screen.getByRole('region',{name:'Calendário de ausências'});
  expect(calendar.querySelectorAll('ol.people-absence-calendar-grid > li:not(.is-blank)')).toHaveLength(30);
  expect(screen.getByLabelText(/^02\/11\/2026: 1 falta/)).toBeInTheDocument();
  expect(screen.getByLabelText(/^03\/11\/2026: 1 falta parcial/)).toBeInTheDocument();
  expect(screen.getByRole('link',{name:'Planejar férias'})).toHaveAttribute('href',expect.stringContaining('/ferias?'));
  fireEvent.click(screen.getByRole('button',{name:'Registrar ausência'}));
  expect(screen.getByRole('dialog',{name:'Editor de ausência'})).toHaveTextContent('new');
 });
 it('clears search and URL filters together',()=>{
  mount('/ausencias?from=2026-11-01&to=2026-11-30&employee=ana');
  expect(screen.getByText('Ocorrências no período').closest('.people-kpi').querySelector('strong')).toHaveTextContent('1');
  fireEvent.click(screen.getByRole('button',{name:'Limpar filtros'}));
  expect(screen.getByText('Ocorrências no período').closest('.people-kpi').querySelector('strong')).toHaveTextContent('2');
  expect(screen.queryByRole('button',{name:'Limpar filtros'})).not.toBeInTheDocument();
 });
 it('o calendário mostra quem faltou ao passar o mouse e o clique filtra o dia',async()=>{
  const user=userEvent.setup();
  mount('/ausencias?from=2026-11-01&to=2026-11-30');
  const calendar=screen.getByRole('region',{name:'Calendário de ausências'});
  const day=screen.getByRole('button',{name:/^03\/11\/2026: 1 falta parcial/});
  const card=day.parentElement.querySelector('[role=tooltip]');
  expect(card).toHaveTextContent('Ana');
  expect(card).toHaveTextContent('Falta parcial · 06:00 às 10:00');
  expect(calendar.querySelector('[role=tooltip]')).toBeInTheDocument();
  await user.click(day);
  expect(day).toHaveAttribute('aria-pressed','true');
  const records=screen.getByText('Registros de ausência').closest('.people-panel');
  expect(records).toHaveTextContent('1 registro(s) no período');
  expect(records).toHaveTextContent('Ana');
  expect(records).not.toHaveTextContent('Bruno');
  await user.click(screen.getByRole('button',{name:/Dia 03\/11\/2026/}));
  expect(records).toHaveTextContent('2 registro(s) no período');
 });
 it('os cards de cima filtram: afastamentos em aberto e colaboradores com ausência',async()=>{
  const user=userEvent.setup();
  state.data.employments.push({id:'job-b',employee_id:'bruno'});
  state.data.absences.push({id:'hr-2',employee_id:'bruno',employment_id:'job-b',starts_at:'2026-11-10T03:00:00Z',ends_at:null,type:'afastamento',status:'confirmed',revision:1});
  mount('/ausencias?from=2026-11-01&to=2026-11-30');
  const records=screen.getByText('Registros de ausência').closest('.people-panel');
  const kpis=within(screen.getByRole('region',{name:'Resumo das ausências'}));
  await user.click(kpis.getByRole('button',{name:/Afastamentos em aberto/}));
  expect(kpis.getByRole('button',{name:/Afastamentos em aberto/})).toHaveAttribute('aria-pressed','true');
  expect(records).toHaveTextContent('1 registro(s) no período');
  expect(records).toHaveTextContent('Bruno');
  await user.click(kpis.getByRole('button',{name:/Colaboradores com ausência/}));
  const people=screen.getByLabelText('Colaboradores com ausência',{selector:'div'});
  expect(people).toHaveTextContent('Bruno2');
  await user.click(screen.getByRole('button',{name:/^Ana\s*1$/}));
  expect(screen.getByLabelText('Colaborador da ausência')).toHaveValue('ana');
  await user.click(kpis.getByRole('button',{name:/Ocorrências no período/}));
  expect(kpis.getByRole('button',{name:/Afastamentos em aberto/})).toHaveAttribute('aria-pressed','false');
 });
});
