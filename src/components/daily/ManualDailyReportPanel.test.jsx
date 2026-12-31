import { refreshPeopleAfterSave } from '@/lib/peopleRefresh';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { newDailyReport, REPORT_SHIFTS } from '@/lib/manualDailyReport';
const mocks=vi.hoisted(()=>({command:vi.fn(),read:vi.fn(),lots:vi.fn(),stages:vi.fn(),toast:{success:vi.fn(),error:vi.fn(),info:vi.fn()},write:true}));
vi.mock('@/lib/manualReportLots',()=>({fetchManualReportLots:mocks.lots,fetchManualReportLotStages:mocks.stages,LOT_STATUS_LABELS:{scheduled:'Programado',in_progress:'Em produção',completed:'Concluído',closed:'Encerrado'}}));
vi.mock('@/lib/manualReportImageText',()=>({readManualReportImage:mocks.read}));
vi.mock('@/lib/manualDailyReportService',()=>({manualReportCommand:mocks.command,reportRequestId:()=>crypto.randomUUID()}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{}}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:{id:'actor',name:'Gil',permission_version:'v1'}})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>({id:'lsm',name:'LSM',accountId:'actor',generation:1})}));
vi.mock('sonner',()=>({toast:mocks.toast}));
vi.mock('@/components/reports/ExportReportMenu',()=>({default:()=>null}));
import Panel from './ManualDailyReportPanel';
import Section from './ManualDailyReportSection';
const cells=[{id:'corte',name:'Corte'},{id:'emb',name:'Embalagem'}];
const people=[{employee_id:'ana',operator_id:'op-ana',name:'Ana Souza',registration:'500001',cell_name:'Embalagem',cells:['Embalagem'],shift:'1º Turno'},{employee_id:'bruno',operator_id:'op-bruno',name:'Bruno Lima',registration:'500002',cell_name:'Embalagem',cells:['Embalagem'],shift:'1º Turno'}];
function renderPanel(Component=Panel, props={}) {
 const query=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});
 const onDateChange=vi.fn();
 return { ...render(<MemoryRouter><QueryClientProvider client={query}><Component date="2026-10-21" onDateChange={onDateChange} goalsReady={false} {...props}/></QueryClientProvider></MemoryRouter>), queryClient: query, onDateChange };
}
// O jsdom não abre <details> pelo toque no <summary>.
const openOptions=label=>{screen.getByLabelText('Opções de '+label).closest('details').open=true;};
beforeEach(()=>{
 localStorage.clear(); mocks.write=true;
 mocks.stages.mockReset();mocks.stages.mockResolvedValue({});
 mocks.lots.mockReset();mocks.lots.mockResolvedValue({lots:[],unavailable:false});
 mocks.command.mockReset();
 mocks.command.mockImplementation(async args=>({sector_id:'lsm',date:args.date,revision:args.report?args.expectedRevision+1:0,report:args.report||null,can_write:mocks.write,cells,people,leaves:[],preferences:{}}));
});
const registeredAbsence = (cell = 'Embalagem', revision = 1) => ({id:'registered-ana',source:'hr_absence',source_refs:[{id:'hr-ana',revision}],employee_id:'ana',operator_id:'op-ana',name:'Ana Souza',cell_id:cell==='Corte'?'corte':'emb',cell_name:cell,shift:'1º Turno',type:'ausencia',reason:'',started_on:'2026-10-21',ended_on:null,temporal_basis:'registered_schedule'});
describe('ausências cadastradas e relatório manual',()=>{
 it('preserva um lançamento manual legado com source arbitrário sem tratá-lo como referência HR',async()=>{
  const original=mocks.command.getMockImplementation(),saved=newDailyReport('2026-10-21',cells);
  saved.absences=[{id:'legacy-manual',source:'hr_absence',employee_id:'ana',name:'Ana Souza',cell_name:'Embalagem',shift:'1º Turno',type:'falta',reason:'Motivo informado',revision:1}];
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:args.report?2:1}));
  renderPanel();await screen.findByRole('button',{name:'Editar ausência de Ana Souza'});
  expect(screen.queryByRole('link',{name:'Ana Souza'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Editar ausência de Ana Souza'}));
  expect(screen.getByLabelText('Justificativa de Ana Souza')).toHaveValue('Motivo informado');
  fireEvent.click(screen.getByRole('button',{name:'Remover ausência de Ana Souza'}));
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.removed_absences).toEqual([{id:'legacy-manual',revision:1}]);
 });
 it('mostra o atraso e o banco de horas com o horário, na tabela e na mensagem, e salva só a referência',async()=>{
  const original=mocks.command.getMockImplementation(),row=registeredAbsence();
  const registered_absences={rows:[row],pending_count:0,details:{[row.id]:{registered_at:'2026-10-21T18:00:00Z',occurrences:[{kind:'atraso',from:'06:00',until:'07:15',minutes:75},{kind:'saida_antecipada',from:'14:00',until:'14:45',minutes:45,time_bank:45}]}}};
  mocks.command.mockImplementation(async args=>({...await original(args),registered_absences}));
  renderPanel();
  const line=(await screen.findByRole('link',{name:'Ana Souza'})).closest('tr');
  expect(within(line).getByText('Atraso')).toBeInTheDocument();expect(within(line).getByText('chegou às 07:15 · 1h15')).toBeInTheDocument();expect(within(line).getByText('saiu às 14:00 · 45 min')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  const message=screen.getByLabelText('Prévia do relatório manual').textContent.split('Mensagem pronta para copiar')[1];
  expect(message).toContain('  Atraso: chegou às 07:15 (1h15)\n  Banco de horas: saiu às 14:00 (45 min)');expect(message).not.toContain('Ausência cadastrada');
  fireEvent.click(screen.getAllByRole('button',{name:'Salvar / atualizar relatório'})[0]);
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.absences).toEqual([row]);
 });
 it('ausência lançada depois do último salvamento entra sozinha, com aviso, e pode ser salva sem outra alteração',async()=>{
  const original=mocks.command.getMockImplementation(),row=registeredAbsence(),saved=newDailyReport('2026-10-21',cells);
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:args.report?2:1,updated_at:args.report?'2026-10-21T23:00:00Z':'2026-10-21T17:00:00Z',registered_absences:{rows:[row],pending_count:0,details:{[row.id]:{registered_at:'2026-10-21T18:00:00Z',occurrences:[{kind:'atraso',from:'06:00',until:'07:15',minutes:75}]}}}}));
  renderPanel();
  expect(await screen.findByText(/A ausência de Ana Souza foi lançada depois do último salvamento/)).toBeInTheDocument();
  const button=screen.getAllByRole('button',{name:'Salvar / atualizar relatório'})[0];expect(button).toBeEnabled();
  fireEvent.click(button);
  await waitFor(()=>expect(mocks.command.mock.calls.find(([args])=>args.report)?.[0].report.absences).toEqual([row]));
  await waitFor(()=>expect(screen.queryByText(/depois do último salvamento/)).not.toBeInTheDocument());
 });
 it('ausência sem jornada no dia mostra de onde veio o turno',async()=>{
  const original=mocks.command.getMockImplementation(),row={...registeredAbsence(),shift:'2º Turno',shift_basis:'operator'};
  mocks.command.mockImplementation(async args=>({...await original(args),registered_absences:{rows:[row],pending_count:0}}));
  renderPanel();
  const link=await screen.findByRole('link',{name:'Ana Souza'});
  const line=link.closest('tr');
  expect(within(line).getByText('pelo cadastro de operador')).toHaveAttribute('title',expect.stringMatching(/Sem jornada neste dia/));
  expect(within(line).getByText(/2º Turno/)).toBeInTheDocument();
 });
 it('preenche um novo relatório e retira só a referência sem cancelar a ocorrência',async()=>{
  const original=mocks.command.getMockImplementation(),row=registeredAbsence();
  mocks.command.mockImplementation(async args=>({...await original(args),registered_absences:{rows:[row],pending_count:0}}));
  renderPanel();
  expect(await screen.findByRole('link',{name:'Ana Souza'})).toHaveAttribute('href','/ausencias?absence=hr-ana');
  expect(screen.queryByLabelText('Justificativa de Ana Souza')).not.toBeInTheDocument();
  expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(false);
  fireEvent.click(screen.getByRole('button',{name:'Retirar do relatório: Ana Souza'}));
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  const saved=mocks.command.mock.calls.find(([args])=>args.report)[0].report;
  expect(saved.absences).toEqual([]);expect(saved.removed_absences).toBeUndefined();
 });
 it('preenche ao selecionar a célula sem perder a produção ou gravar antes de salvar',async()=>{
  const original=mocks.command.getMockImplementation();let rows=[];
  mocks.command.mockImplementation(async args=>({...await original(args),registered_absences:{rows,pending_count:0}}));
  renderPanel();await screen.findByLabelText('Peças embaladas · 1º Turno');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'37'}});
  rows=[registeredAbsence('Corte')];
  fireEvent.change(screen.getByLabelText('Célula das ausências'),{target:{value:'Corte'}});
  await screen.findByRole('link',{name:'Ana Souza'});
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(37);
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.absences).toEqual(rows);
 });
 it('mantém a revisão histórica até atualização explícita com uma leitura nova',async()=>{
  const original=mocks.command.getMockImplementation(),saved=newDailyReport('2026-10-21',cells);
  saved.absences=[registeredAbsence()];
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:args.report?3:2,registered_absences:{rows:[registeredAbsence('Embalagem',2)],pending_count:1}}));
  renderPanel();await screen.findByRole('button',{name:'Atualizar ausências cadastradas'});
  expect(screen.getByText(/A origem de uma ausência foi alterada/)).toBeVisible();
  expect(screen.getByText(/não entraram sozinhas/)).toBeVisible();
  expect(mocks.command).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Atualizar ausências cadastradas'}));
  await waitFor(()=>expect(mocks.command).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(screen.queryByText(/A origem de uma ausência foi alterada/)).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.absences[0].source_refs[0].revision).toBe(2);
  expect(saved.absences[0].source_refs[0].revision).toBe(1);
 });
});
describe('manual production report interactions',()=>{
 it('refreshes registered people after an assignment without discarding an unsaved production draft',async()=>{
  const original=mocks.command.getMockImplementation();let currentPeople=people;
  mocks.command.mockImplementation(async args=>({...await original(args),people:currentPeople}));
  const {queryClient}=renderPanel();await screen.findByLabelText('Peças embaladas · 1º Turno');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'37'}});
  fireEvent.change(screen.getByLabelText('Buscar colaborador para absenteísmo'),{target:{value:'Nova pessoa'}});
  expect(screen.queryByRole('checkbox',{name:'Nova pessoa vinculada'})).not.toBeInTheDocument();
  currentPeople=[...people,{employee_id:'new',name:'Nova pessoa vinculada',cell_name:'Embalagem',shift:'1º Turno'}];
  await refreshPeopleAfterSave(queryClient,{profileId:'supervisor'});
  expect(await screen.findByRole('checkbox',{name:'Nova pessoa vinculada'})).toBeVisible();
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(37);
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
 });

 it('removes a persisted leave card and saves its revision-checked correction with the production',async()=>{
  const saved=newDailyReport('2026-10-21',cells);
  const absence={id:'leave-id',employee_id:'ana',name:'Ana Souza',shift:'1º Turno',cell_name:'Embalagem',type:'afastamento',reason:'Correção de registro',revision:3,started_on:'2026-10-20',ended_on:null};
  saved.absences=[absence]; saved.rows.find(r=>r.key==='emb').values={'1º Turno':'80'};
  mocks.command.mockImplementation(async args=>({sector_id:'lsm',date:args.date,revision:args.report?5:4,report:args.report||saved,can_write:true,cells,people,leaves:[absence],preferences:{}}));
  renderPanel(); await screen.findByRole('button',{name:'Remover ausência de Ana Souza'});
  fireEvent.click(screen.getByRole('button',{name:'Remover ausência de Ana Souza'}));
  expect(screen.queryByRole('group',{name:'Ausência de Ana Souza'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  const write=mocks.command.mock.calls.find(([args])=>args.report)[0];
  expect(write.report.absences).toEqual([]);expect(write.report.removed_absences).toEqual([{id:'leave-id',revision:3}]);
  expect(write.report.rows.find(r=>r.key==='emb').values['1º Turno']).toBe('80');
 });

 it('keeps an image from another day in an editable preview without writing or changing the current draft',async()=>{
  mocks.read.mockResolvedValue('Data: 19/10/2026 | Turno: 2º\nSupervisor: Ricardo\nPeças embaladas: 500 peças');
  vi.stubGlobal('URL',Object.assign(URL,{createObjectURL:vi.fn(()=>'blob:test'),revokeObjectURL:vi.fn()}));
  const {onDateChange}=renderPanel(); await screen.findByLabelText('Peças embaladas · Total');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  fireEvent.click(screen.getByText('Importação, responsáveis e orientações'));
  fireEvent.click(screen.getByRole('button',{name:'Importar imagem ou mensagem'}));
  fireEvent.change(screen.getByLabelText('Imagem da produção manual'),{target:{files:[new File(['test'],'relatorio.png',{type:'image/png'})]}});
  await screen.findByLabelText('Quantidade reconhecida 1');
  expect(screen.getByLabelText('Quantidade reconhecida 1')).toHaveValue(500);
  expect(screen.getByRole('button',{name:'Preencher relatório com 1 quantidade(s)'})).toBeDisabled();
  expect(screen.getByRole('alert')).toHaveTextContent('Selecione no relatório a data encontrada');
  expect(onDateChange).not.toHaveBeenCalled();
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(80);
 });
 it('reviews, applies and reimports selected quantities without writing until the explicit save',async()=>{
  renderPanel(); await screen.findByLabelText('Peças embaladas · Total');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  fireEvent.change(screen.getByLabelText('Observações do relatório manual'),{target:{value:'Observação preservada'}});
  fireEvent.click(screen.getByText('Importação, responsáveis e orientações'));
  fireEvent.click(screen.getByRole('button',{name:'Importar imagem ou mensagem'}));
  const text=screen.getByLabelText('Mensagem de produção para importar');
  const apply=async quantity=>{
   fireEvent.change(text,{target:{value:`Data: 21/10/2026\nTurno: 2º\nSupervisor: Gil\nPeças embaladas: ${quantity} peças`}});
   fireEvent.click(screen.getByRole('button',{name:'Analisar mensagem'}));
   await screen.findByLabelText('Quantidade reconhecida 1');
   fireEvent.click(screen.getByRole('button',{name:'Preencher relatório com 1 quantidade(s)'}));
  };
  await apply(50);
  expect(screen.getByLabelText('Peças embaladas · Total')).toHaveValue(130);
  await apply(60);
  expect(screen.getByLabelText('Peças embaladas · Total')).toHaveValue(140);
  expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(false);
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(80);
  expect(screen.getByLabelText('Peças embaladas · 2º Turno')).toHaveValue(60);
  expect(screen.getByLabelText('Observações do relatório manual')).toHaveValue('Observação preservada');
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  const saved=mocks.command.mock.calls.find(([args])=>args.report)[0].report;
  expect(saved.rows.find(row=>row.key==='emb')).toMatchObject({total:'140',values:{'1º Turno':'80','2º Turno':'60'}});
  expect(saved.supervisors['2º Turno']).toBe('Gil');
  expect(saved.notes).toBe('Observação preservada');
 });
 it('mostra os lotes em operação vindos do sistema; sem lote selecionado a mensagem vai no padrão',async()=>{
  mocks.lots.mockResolvedValue({unavailable:false,lots:[
   {batch_id:'b1',code:'16153',cells:[],planned:1750,completed:1701,percent:97.44,customers:4,orders:14,started_on:null,imported_on:'2026-10-11',completed_on:null,status:'in_progress',customer:null},
   {batch_id:'b2',code:'QA7',cells:[{cell:'Corte',shifts:['1º Turno']},{cell:'Bordo',shifts:['2º Turno']}],planned:24,completed:24,percent:100,customers:1,orders:3,started_on:'2026-10-20',imported_on:'2026-10-19',completed_on:'2026-10-21',status:'closed',customer:'Cliente Exemplo'},
   {batch_id:'b3',code:'16189',cells:[],planned:2854,completed:0,percent:0,customers:5,orders:31,started_on:null,imported_on:'2026-10-21',completed_on:null,status:'scheduled',customer:null}]});
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  await waitFor(()=>expect(within(table).getAllByRole('row')).toHaveLength(4));
  expect(mocks.lots).toHaveBeenCalledWith(expect.objectContaining({date:'2026-10-21'}));
  const rows=within(table).getAllByRole('row');
  expect(within(rows[0]).getAllByRole('columnheader').map(cell=>cell.textContent)).toEqual(['Selecionar','Lote','Situação','Andamento','Clientes','Entrada','Leitura no dia']);
  expect(rows[1]).toHaveTextContent('16153');expect(within(rows[1]).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['','Em produção','97,44%1.701 produzidas de 1.750faltam 49','4 clientes','11/10/2026','—']);
  expect(within(rows[2]).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['','Encerrado em 21/10/2026','100%24 produzidas de 24nada falta','Cliente Exemplo','20/10/2026','Corte, Bordo']);
  expect(within(rows[3]).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['','Programado','0%0 produzidas de 2.854faltam 2.854','5 clientes','21/10/2026','—']);
  // Sem texto digitado, a tabela manual não aparece; o campo livre continua disponível.
  expect(screen.queryByRole('table',{name:'Lotes informados no ATR'})).not.toBeInTheDocument();
  expect(screen.getByLabelText('Lotes em operação no ATR')).toHaveValue('');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  const message=screen.getByLabelText('Prévia do relatório manual').textContent.split('Mensagem pronta para copiar')[1];
  // Nenhum lote selecionado: a mensagem vai no padrão, sem lote e sem metas.
  expect(message).toContain('📦 *EMBALAGEM — PRODUÇÃO DO DIA*');expect(message).not.toMatch(/LOTE|METAS|16153|Cliente Exemplo/);
  // Os lotes são leitura do sistema: nada deles é gravado no relatório.
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.lots).toBeUndefined();
 });
 const systemLots=[
   {batch_id:'b1',code:'16153',cells:[],planned:1750,completed:1701,percent:97.44,customers:4,orders:14,started_on:null,imported_on:'2026-10-11',completed_on:null,status:'in_progress',customer:null},
   {batch_id:'b3',code:'16189',cells:[],planned:2854,completed:0,percent:0,customers:5,orders:31,started_on:null,imported_on:'2026-10-21',completed_on:null,status:'scheduled',customer:null}];
 const messageText=()=>screen.getByLabelText('Prévia do relatório manual').textContent.split('Mensagem pronta para copiar')[1];
 it('o lote selecionado leva o andamento para a mensagem, fica salvo e pode sair só desta mensagem',async()=>{
  mocks.lots.mockResolvedValue({unavailable:false,lots:systemLots});
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  fireEvent.click(await within(table).findByRole('checkbox',{name:'Selecionar lote 16153'}));
  expect(screen.getByText(/a mensagem leva as metas e o andamento dele/)).toHaveTextContent('Lote 16153 selecionado: a mensagem leva as metas e o andamento dele.');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(messageText()).toContain('📦 *ANDAMENTO DO LOTE*\n▪️ *Lote 16153*\n  Andamento: 97,44%\n  Produzidas: 1.701 de 1.750 peças\n  Faltam: 49 peças');
  expect(messageText()).not.toContain('16189');
  // Metas fora do ar não seguram o relatório: a tela avisa e o andamento segue.
  expect(screen.getByText('Metas indisponíveis agora: a mensagem leva só o andamento.')).toBeInTheDocument();
  expect(screen.queryByRole('checkbox',{name:'Incluir metas'})).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('checkbox',{name:'Metas e andamento do lote 16153'}));
  fireEvent.click(screen.getAllByRole('button',{name:'Gerar relatório'})[0]);
  expect(messageText()).not.toMatch(/LOTE|16153/);
  fireEvent.click(screen.getAllByRole('button',{name:'Salvar / atualizar relatório'})[0]);
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.productionLots).toEqual([{batch_id:'b1',code:'16153'}]);
  expect(mocks.stages).not.toHaveBeenCalled();
 });
 it('com lote selecionado as metas entram sozinhas',async()=>{
  mocks.lots.mockResolvedValue({unavailable:false,lots:systemLots});
  renderPanel(Panel,{goalsReady:true,goalContext:{goals:[{id:'g',date:'2026-10-21',cell_name:'Embalagem',shift:'1º Turno',metric_unit:'pieces',target:100,capacity:300}],calendar:[]}});
  const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  fireEvent.change(await screen.findByLabelText('Peças embaladas · 1º Turno'),{target:{value:'80'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(messageText()).not.toContain('METAS');
  fireEvent.click(await within(table).findByRole('checkbox',{name:'Selecionar lote 16153',hidden:true}));
  fireEvent.click(screen.getAllByRole('button',{name:'Gerar relatório'})[0]);
  expect(messageText()).toContain('🎯 *METAS*');
 });
 it('detalha o lote por etapa: na mensagem do dia e no relatório só do lote',async()=>{
  mocks.lots.mockResolvedValue({unavailable:false,lots:systemLots});
  mocks.stages.mockResolvedValue({b1:[{stage_code:'cut',required_pieces:1750,effective_completed_pieces:1750},{stage_code:'packaging',required_pieces:1750,effective_completed_pieces:1701}]});
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  fireEvent.click(await within(table).findByRole('checkbox',{name:'Selecionar lote 16153'}));
  expect(mocks.stages).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByRole('checkbox',{name:'Detalhar por etapa produtiva'})[0]);
  await waitFor(()=>expect(mocks.stages).toHaveBeenCalledWith(expect.objectContaining({batchIds:['b1']})));
  await waitFor(()=>expect(screen.queryByText('Lendo as etapas do lote…')).not.toBeInTheDocument());
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(messageText()).toContain('  ✅ Corte: 1.750 de 1.750\n  🟨 Embalagem: 1.701 de 1.750 · faltam 49');
  fireEvent.click(screen.getByText('Relatório por etapa'));
  await waitFor(()=>expect(messageText()).toContain('📦 *RELATÓRIO DO LOTE 16153*'));
  expect(messageText()).toMatch(/🕐 Posição de \d\d\/\d\d às \d\d:\d\d/);
  const sheet=document.querySelector('.manual-document-sheet header');
  expect(sheet).toHaveTextContent(/Posição de \d\d\/\d\d às \d\d:\d\d/);expect(sheet).not.toHaveTextContent('Turno');
  expect(messageText()).toContain('🔧 *ETAPAS PRODUTIVAS*\n✅ *Corte*\n  1.750 de 1.750 peças (100%)');
  expect(screen.getByLabelText('Formato da mensagem')).toHaveValue('lots');
  fireEvent.click(screen.getAllByRole('button',{name:'Salvar / atualizar relatório'})[0]);
  await waitFor(()=>expect(mocks.command.mock.calls.find(([args])=>args.report)?.[0].report.lotStages).toBe(true));
 });
 it('etapas indisponíveis avisam e não geram relatório pela metade',async()=>{
  mocks.lots.mockResolvedValue({unavailable:false,lots:systemLots});mocks.stages.mockRejectedValue(new Error('sem rede'));
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  fireEvent.click(await within(table).findByRole('checkbox',{name:'Selecionar lote 16153'}));
  fireEvent.click(screen.getByText('Relatório por etapa'));
  await screen.findByRole('button',{name:'Tentar de novo'},{timeout:4000});
  expect(screen.queryByLabelText('Prévia do relatório manual')).not.toBeInTheDocument();
  expect(mocks.toast.error).toHaveBeenCalledWith(expect.stringMatching(/Não foi possível ler as etapas do lote/));
 });
 it('sem lote aberto ou com a consulta indisponível o relatório segue normalmente',async()=>{
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes em operação na data'});
  await waitFor(()=>expect(table).toHaveTextContent('Nenhum lote aberto nesta data.'));
  cleanup();mocks.lots.mockResolvedValue({lots:[],unavailable:true});
  renderPanel();
  await waitFor(()=>expect(screen.getByRole('table',{name:'Lotes em operação na data'})).toHaveTextContent('Não foi possível consultar os lotes agora.'));
  expect(screen.getByRole('button',{name:'Gerar relatório'})).not.toBeDisabled();
 });
 it('no celular as seções de máquina abrem recolhidas, a que tem lançamento fica aberta, e o toque abre e fecha',async()=>{
  const original=window.matchMedia;
  window.matchMedia=query=>({matches:/max-width:\s*600px/.test(query),media:query,addEventListener:()=>{},removeEventListener:()=>{}});
  try {
   const base=mocks.command.getMockImplementation();const saved=newDailyReport('2026-10-21',cells);
   const filled=saved.rows.find(row=>row.key==='s1');filled.values={'1º Turno':'12'};filled.total='12';
   mocks.command.mockImplementation(async args=>({...await base(args),report:args.report||saved,revision:1}));
   renderPanel();
   const cut=await screen.findByRole('button',{name:/Seccionadora/});
   expect(cut).toHaveAttribute('aria-expanded','true');expect(cut).toHaveTextContent('1 com lançamento');
   expect(screen.getByLabelText('Biesse 1 · Seccionadora')).toHaveValue(12);
   const edge=screen.getByRole('button',{name:/Coladeira/});
   expect(edge).toHaveAttribute('aria-expanded','false');expect(edge).toHaveTextContent(/7 linhas$/);
   expect(screen.queryByLabelText('Homag 1 · Coladeira')).not.toBeInTheDocument();
   fireEvent.click(edge);
   expect(screen.getByRole('button',{name:/Coladeira/})).toHaveAttribute('aria-expanded','true');
   expect(screen.getByLabelText('Homag 1 · Coladeira')).toBeInTheDocument();
   fireEvent.click(screen.getByRole('button',{name:/Seccionadora/}));
   expect(screen.queryByLabelText('Biesse 1 · Seccionadora')).not.toBeInTheDocument();
   // Teclado: Enter e espaço também abrem e fecham.
   fireEvent.keyDown(screen.getByRole('button',{name:/Seccionadora/}),{key:'Enter'});
   expect(screen.getByLabelText('Biesse 1 · Seccionadora')).toBeInTheDocument();
   fireEvent.keyDown(screen.getByRole('button',{name:/Seccionadora/}),{key:' '});
   expect(screen.queryByLabelText('Biesse 1 · Seccionadora')).not.toBeInTheDocument();
   // Embalagem não é seção de máquina e segue sempre visível; escolher uma seção no filtro mostra a lista direta.
   expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toBeInTheDocument();
   fireEvent.change(screen.getByLabelText('Seção de produção do relatório'),{target:{value:'Usinagem'}});
   expect(screen.queryByRole('button',{name:/Usinagem/})).not.toBeInTheDocument();
   expect(screen.getByLabelText('Rover A · Usinagem')).toBeInTheDocument();
  } finally { window.matchMedia=original; }
 });
 it('shows only informed ATR columns and preserves the historical source text until Save',async()=>{
  const original=mocks.command.getMockImplementation();const saved=newDailyReport('2026-10-21',cells);saved.atrLots='15937 / 15940';
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:1}));
  renderPanel();const table=await screen.findByRole('table',{name:'Lotes informados no ATR'});
  const rows=within(table).getAllByRole('row');expect(rows).toHaveLength(3);
  expect(rows[1]).toHaveTextContent('15937');expect(rows[2]).toHaveTextContent('15940');
  expect(within(rows[1]).getAllByRole('cell').map(cell=>cell.textContent)).toEqual(['—','—','—','—','—']);
  const text='15937 | Cozinha, Premium | Corte | 07:10 | | Programado';
  fireEvent.change(screen.getByLabelText('Lotes em operação no ATR'),{target:{value:text}});
  expect(table).toHaveTextContent('Cozinha, Premium');expect(table).toHaveTextContent('07:10');expect(table).toHaveTextContent('Programado');
  expect(within(table).getAllByRole('row')).toHaveLength(2);
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.atrLots).toBe(text);
 });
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
 it('confirms a legacy reported name explicitly and preserves its identity, dates and reason until Save',async()=>{
  const original=mocks.command.getMockImplementation();
  const report=newDailyReport('2026-10-21',cells);
  report.absences=[{id:'legacy',name:'Ana',cell_name:'Embalagem',shift:'1º Turno',type:'falta',reason:'Justificativa preservada',started_on:'2026-10-21',ended_on:'2026-10-22',revision:3}];
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||report,revision:args.report?4:3}));
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Confirmar vínculo de Ana'),{target:{value:'ana'}});
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
  expect(screen.getByLabelText('Justificativa de Ana Souza')).toHaveValue('Justificativa preservada');
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  expect(mocks.command.mock.calls.find(([args])=>args.report)[0].report.absences[0]).toMatchObject({id:'legacy',employee_id:'ana',operator_id:'op-ana',revision:3,started_on:'2026-10-21',ended_on:'2026-10-22',reason:'Justificativa preservada'});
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

describe('manual mobile report consolidation and safe recovery',()=>{
 it('loads the saved first shift, preserves its historical supervisor, and consolidates the second shift message',async()=>{
  const original=mocks.command.getMockImplementation();
  const saved=newDailyReport('2026-10-21',cells);saved.supervisors={'1º Turno':'Nome histórico','2º Turno':''};
  saved.rows.find(row=>row.key==='emb').values={'1º Turno':'2279'};
  mocks.command.mockImplementation(async args=>({...await original(args),revision:1,report:args.report||saved,
   supervisors:[{id:'a',name:'Responsável cadastrado atual'},{id:'b',name:'Responsável B'}],supervisor_defaults:{'1º Turno':'Nome diferente'}}));
  renderPanel();expect(await screen.findByLabelText('Peças embaladas · 1º Turno')).toHaveValue(2279);
  expect(screen.getByLabelText('Supervisor do relatório manual')).toHaveValue('Nome histórico');
  expect(document.querySelector('#manual-supervisors').textContent).toContain('Responsável cadastrado atual');
  expect(document.querySelector('#manual-supervisors').textContent).not.toContain('Jader');
  fireEvent.change(screen.getByLabelText('Seção de produção do relatório'),{target:{value:'Embalagem'}});
  expect(screen.queryByLabelText('Homag 1 · Coladeira')).not.toBeInTheDocument();
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(2279);
  fireEvent.change(screen.getByLabelText('Turno do relatório manual'),{target:{value:'2º Turno'}});
  fireEvent.change(screen.getByLabelText('Supervisor do relatório manual'),{target:{value:'Responsável B'}});
  fireEvent.change(screen.getByLabelText('Peças embaladas · 2º Turno'),{target:{value:'1089'}});
  fireEvent.change(screen.getByLabelText('Leo Mob embalado · 2º Turno'),{target:{value:'586'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  const text=screen.getByLabelText('Prévia do relatório manual').textContent;
  expect(text).toContain('🔄 Turno: 1º\n👤 Supervisor: Nome histórico');expect(text).toContain('🔄 Turno: 2º\n👤 Supervisor: Responsável B');
  expect(text).toContain('Total: 3.368 peças');expect(text).toContain('Total: 586 un');
  // O resumo por célula e setor muda só a mensagem gerada: os lançamentos continuam por máquina.
  fireEvent.click(screen.getByRole('checkbox',{name:'Resumir por célula e setor'}));
  // Mudar uma opção refaz a mensagem sozinha, sem pedir "Gerar relatório" de novo.
  // O documento da prévia segue por máquina; a mensagem para copiar é que vira resumo.
  const summary=screen.getByLabelText('Prévia do relatório manual').textContent.split('Mensagem pronta para copiar')[1];
  expect(summary).toContain('PRODUÇÃO POR CÉLULA — DO DIA');expect(summary).toContain('▪️ *Embalagem*\n  1º Turno: 2.279 peças\n  2º Turno: 1.089 peças\n  Total: 3.368 peças');
  expect(summary).not.toContain('Leo Mob');expect(summary).not.toContain('586 un');
  fireEvent.click(screen.getByRole('checkbox',{name:'Resumir por célula e setor'}));
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveAttribute('inputmode','numeric');
  expect(screen.getByLabelText('Peças embaladas · Total').closest('table')).toHaveClass('manual-report-entry-table');
 });
 it('rebases disjoint shifts once and preserves an uncertain rebased request ID for a safe retry',async()=>{
  const original=mocks.command.getMockImplementation();const baseline=newDailyReport('2026-10-21',cells);
  const remote=structuredClone(baseline);remote.rows.find(row=>row.key==='emb').values={'1º Turno':'25'};remote.rows.find(row=>row.key==='emb').total='25';remote.supervisors['1º Turno']='Supervisor A';
  let reads=0,writes=0;
  mocks.command.mockImplementation(async args=>{
   if(!args.report){reads++;return {...await original(args),report:reads===1?baseline:remote,revision:reads===1?1:2};}
   writes++;if(writes===1)throw Object.assign(new Error('Revisão mudou'),{code:'MANUAL_REPORT_STALE'});
   if(writes===2)throw new Error('Resposta perdida depois do envio');
   return original(args);
  });
  renderPanel();await screen.findByLabelText('Peças embaladas · 2º Turno');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 2º Turno'),{target:{value:'10'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.toast.error).toHaveBeenCalledWith('Resposta perdida depois do envio'));
  await waitFor(()=>expect(screen.getByRole('button',{name:'Salvar / atualizar relatório'})).not.toBeDisabled());
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(25);
  expect(screen.getByLabelText('Peças embaladas · Total')).toHaveValue(35);
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(3));
  const calls=mocks.command.mock.calls.filter(([args])=>args.report).map(([args])=>args);
  expect(calls[1].expectedRevision).toBe(2);expect(calls[1].requestId).toBe(calls[2].requestId);
  expect(calls[1].report.rows.find(row=>row.key==='emb').values).toEqual({'1º Turno':'25','2º Turno':'10'});
 });
 it('never retries a conflicting quantity and keeps the local draft with the saved version available for comparison',async()=>{
  const original=mocks.command.getMockImplementation();const baseline=newDailyReport('2026-10-21',cells);
  baseline.rows.find(row=>row.key==='emb').values={'1º Turno':'10'};
  const remote=structuredClone(baseline);remote.rows.find(row=>row.key==='emb').values={'1º Turno':'12'};
  let reads=0;
  mocks.command.mockImplementation(async args=>{
   if(args.report)throw Object.assign(new Error('Revisão mudou'),{code:'MANUAL_REPORT_STALE'});
   reads++;return {...await original(args),revision:reads,report:reads===1?baseline:remote};
  });
  renderPanel();await screen.findByLabelText('Peças embaladas · 1º Turno');
  fireEvent.change(screen.getByLabelText('Peças embaladas · 1º Turno'),{target:{value:'11'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await screen.findByText('Conferir relatório salvo');
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1);
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(11);
  expect(screen.getByRole('alert')).toHaveTextContent('rascunho foi preservado');
  expect(screen.getByRole('alert')).toHaveTextContent('1º Turno: 12 peças');
 });
 it('does not keep the editor disabled while a post-save analytics invalidation is pending',async()=>{
  const query=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const invalidation=vi.spyOn(query,'invalidateQueries').mockImplementation(()=>new Promise(()=>{}));
  render(<MemoryRouter><QueryClientProvider client={query}><Panel date="2026-10-21" onDateChange={vi.fn()} goalsReady={false}/></QueryClientProvider></MemoryRouter>);
  const input=await screen.findByLabelText('Peças embaladas · 1º Turno');fireEvent.change(input,{target:{value:'15'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(invalidation).toHaveBeenCalled());
  expect(invalidation).toHaveBeenCalledWith({queryKey:['people-workspace']});
  expect(invalidation).toHaveBeenCalledWith({queryKey:['people-dashboard-sources']});
  await waitFor(()=>expect(input).not.toBeDisabled());
  expect(screen.getByRole('button',{name:'Gerar relatório'})).not.toBeDisabled();
  query.clear();
 });
 it('writes a typing burst only after the draft debounce and flushes the latest value when the panel unmounts',async()=>{
  const storage=vi.spyOn(Storage.prototype,'setItem');
  const view=renderPanel();const input=await screen.findByLabelText('Observações do relatório manual');
  storage.mockClear();
  for(const value of ['A','AB','ABC','ABCD'])fireEvent.change(input,{target:{value}});
  expect(storage).not.toHaveBeenCalled();
  await waitFor(()=>expect(storage).toHaveBeenCalledTimes(1),{timeout:1500});
  fireEvent.change(input,{target:{value:'Texto final'}});view.unmount();
  expect(JSON.parse(localStorage.getItem('manual-daily-report-v1/actor/lsm/2026-10-21')).report.notes).toBe('Texto final');
  storage.mockRestore();
 });
});

describe('manual report lazy entry and hidden work',()=>{
 it('opens and requests the report directly when the manual deep link sets initialOpen',async()=>{
  const query=new QueryClient({defaultOptions:{queries:{retry:false}}});
  render(<MemoryRouter><QueryClientProvider client={query}><Section date="2026-10-21" initialOpen goalsReady={false}/></QueryClientProvider></MemoryRouter>);
  expect(screen.getByRole('button',{name:'Relatar produção manual'})).toHaveAttribute('aria-expanded','true');
  await screen.findByLabelText('Supervisor do relatório manual');expect(mocks.command).toHaveBeenCalledTimes(1);
 });
 it('does not fetch a collapsed editor on an unrelated invalidation and resumes when opened',async()=>{
  const view=renderPanel(Section);const toggle=screen.getByRole('button',{name:'Relatar produção manual'});
  fireEvent.click(toggle);await screen.findByLabelText('Supervisor do relatório manual');
  fireEvent.change(screen.getByLabelText('Supervisor do relatório manual'),{target:{value:'Rascunho preservado'}});
  fireEvent.click(toggle);
  await view.queryClient.invalidateQueries({queryKey:['manual-daily-report']});
  expect(mocks.command).toHaveBeenCalledTimes(1);
  fireEvent.click(toggle);await waitFor(()=>expect(mocks.command).toHaveBeenCalledTimes(2));
  expect(screen.getByLabelText('Supervisor do relatório manual')).toHaveValue('Rascunho preservado');
 });
});

describe('draft recovery after a different user saves',()=>{
 it('combines a versioned second-shift draft with the first shift saved meanwhile, without writing automatically',async()=>{
  const base=newDailyReport('2026-10-21',cells),draft=structuredClone(base),remote=structuredClone(base);
  draft.shift='2º Turno';draft.rows.find(row=>row.key==='emb').values={'2º Turno':'10'};draft.rows.find(row=>row.key==='emb').total='10';draft.supervisors['2º Turno']='Supervisor B';
  remote.rows.find(row=>row.key==='emb').values={'1º Turno':'25'};remote.rows.find(row=>row.key==='emb').total='25';remote.supervisors['1º Turno']='Supervisor A';
  localStorage.setItem('manual-daily-report-v1/actor/lsm/2026-10-21',JSON.stringify({revision:0,report:draft,baseReport:base}));
  const original=mocks.command.getMockImplementation();mocks.command.mockImplementation(async args=>({...await original(args),revision:1,report:remote}));
  renderPanel();await screen.findByLabelText('Peças embaladas · 1º Turno');
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(25);expect(screen.getByLabelText('Peças embaladas · 2º Turno')).toHaveValue(10);
  expect(screen.getByLabelText('Peças embaladas · Total')).toHaveValue(35);expect(screen.getByLabelText('Supervisor do relatório manual')).toHaveValue('Supervisor B');
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
 });
 it.each([false,true])('preserves a legacy/conflicting draft separately and never replaces the confirmed report (base=%s)',async withBase=>{
  const base=newDailyReport('2026-10-21',cells),draft=structuredClone(base),remote=structuredClone(base);
  draft.rows.find(row=>row.key==='emb').values={'1º Turno':'11'};remote.rows.find(row=>row.key==='emb').values={'1º Turno':'12'};
  const key='manual-daily-report-v1/actor/lsm/2026-10-21';
  localStorage.setItem(key,JSON.stringify({revision:0,report:draft,...(withBase?{baseReport:base}:{})}));
  const original=mocks.command.getMockImplementation();mocks.command.mockImplementation(async args=>({...await original(args),revision:1,report:remote}));
  const view=renderPanel();await screen.findByLabelText('Peças embaladas · 1º Turno');
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(12);
  expect(screen.getByLabelText('Rascunho anterior preservado')).toHaveTextContent('1º Turno: 11 peças');
  expect(JSON.parse(localStorage.getItem(key+'/previous')).report.rows.find(row=>row.key==='emb').values['1º Turno']).toBe('11');
  expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(0);
  view.unmount();expect(localStorage.getItem(key+'/previous')).not.toBeNull();
 });
});

describe('escolha do formato e novas mensagens', () => {
 it('mantém salvar/atualizar e gera só o segundo turno sem apagar o primeiro', async () => {
  const saved = newDailyReport('2026-10-21', cells); saved.rows.find(row=>row.key==='emb').values={'1º Turno':'2279','2º Turno':'1089'};
  saved.rows.find(row=>row.key==='emb').total='3368'; saved.supervisors={'1º Turno':'Responsável A','2º Turno':'Responsável B'};
  const original=mocks.command.getMockImplementation();mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:1}));
  renderPanel();await screen.findByLabelText('Formato da mensagem');
  fireEvent.change(screen.getByLabelText('Turno do relatório manual'),{target:{value:'2º Turno'}});
  fireEvent.change(screen.getByLabelText('Formato da mensagem'),{target:{value:'shift'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  const preview=screen.getByRole('region',{name:'Prévia do relatório manual'});
  expect(preview).toHaveTextContent('Total: 1.089 peças');expect(preview).not.toHaveTextContent('2.279');
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(2279);
  expect(screen.getByRole('button',{name:'Salvar / atualizar relatório'})).toBeEnabled();
 });
 it('salva textos diferentes por turno sem transformá-los em produção e recupera o rascunho', async () => {
  const first=renderPanel();await screen.findByLabelText('Formato da mensagem');
  fireEvent.change(screen.getByLabelText('Formato da mensagem'),{target:{value:'custom'}});
  fireEvent.change(screen.getByLabelText('Texto da mensagem · 1º Turno'),{target:{value:'Texto primeiro: 9999'}});
  fireEvent.change(screen.getByLabelText('Turno do relatório manual'),{target:{value:'2º Turno'}});
  fireEvent.change(screen.getByLabelText('Texto da mensagem · 2º Turno'),{target:{value:'Texto segundo independente'}});
  expect(screen.getByLabelText('Texto da mensagem · 2º Turno')).toHaveAttribute('maxlength','10000');
  first.unmount();renderPanel();await screen.findByLabelText('Texto da mensagem · 2º Turno');
  expect(screen.getByLabelText('Formato da mensagem')).toHaveValue('custom');
  expect(screen.getByLabelText('Texto da mensagem · 2º Turno')).toHaveValue('Texto segundo independente');
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.filter(([args])=>args.report)).toHaveLength(1));
  const saved=mocks.command.mock.calls.find(([args])=>args.report)[0].report;
  expect(saved.customMessages).toEqual({'1º Turno':'Texto primeiro: 9999','2º Turno':'Texto segundo independente'});
  expect(saved.rows.every(row=>Object.keys(row.values).length===0)).toBe(true);
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(screen.getByRole('region',{name:'Prévia do relatório manual'}).querySelector('pre')).toHaveTextContent(/^Texto segundo independente$/);
 });
 it('consulta o texto salvo sem permitir alteração para um perfil sem escrita', async () => {
  mocks.write=false;const saved=newDailyReport('2026-10-21',cells);saved.customMessages={'1º Turno':'Mensagem confirmada'};
  const original=mocks.command.getMockImplementation();mocks.command.mockImplementation(async args=>({...await original(args),report:saved,revision:1}));
  renderPanel();await screen.findByLabelText('Formato da mensagem');
  fireEvent.change(screen.getByLabelText('Formato da mensagem'),{target:{value:'custom'}});
  expect(screen.getByLabelText('Texto da mensagem · 1º Turno')).toBeDisabled();
  expect(screen.getByLabelText('Texto da mensagem · 1º Turno')).toHaveValue('Mensagem confirmada');
  expect(screen.queryByRole('button',{name:'Salvar / atualizar relatório'})).not.toBeInTheDocument();
 });
});

describe('máquinas cadastradas no relatório manual',()=>{
 it('lista a máquina da célula mesmo quando o nome difere só em espaços ou maiúsculas',async()=>{
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),cells:[...cells,{id:'fur',name:'Furação '}],
   machines:[{id:'nanshing',name:'Nanshing',cell_name:'furação',metric_unit:'pieces'},{id:'outra',name:'Outra',cell_name:'Corte',metric_unit:'sheets'}]}));
  renderPanel();
  const cell=await screen.findByLabelText('Outra célula para apontamento manual');
  fireEvent.change(cell,{target:{value:'fur'}});
  const machine=screen.getByLabelText('Máquina para apontamento manual');
  expect(within(machine).getAllByRole('option').map(option=>option.textContent)).toEqual(['Consolidado da célula','Nanshing','Outra máquina ou posto (digitar o nome)']);
  fireEvent.change(machine,{target:{value:'nanshing'}});
  fireEvent.click(screen.getByRole('button',{name:'Adicionar linha'}));
  expect(await screen.findAllByText('Nanshing')).not.toHaveLength(0);
 });
 it('remove da Embalagem a máquina incluída, com desfazer, e salva sem ela',async()=>{
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),machines:[{id:'mod',name:'Montagem de modulo',cell_name:'Embalagem',metric_unit:'pieces'}]}));
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Outra célula para apontamento manual'),{target:{value:'emb'}});
  fireEvent.change(screen.getByLabelText('Máquina para apontamento manual'),{target:{value:'mod'}});
  fireEvent.click(screen.getByRole('button',{name:'Adicionar linha'}));
  // Nada de excluir à vista: o botão só existe para quem abre o "⋯" da linha, e só na que foi incluída.
  expect(screen.getByRole('button',{name:/do relatório$/}).closest('details').open).toBe(false);
  openOptions('Montagem de modulo · Embalagem');
  expect(screen.getAllByRole('button',{name:/do relatório$/}).map(button=>button.getAttribute('aria-label'))).toEqual(['Remover Montagem de modulo · Embalagem do relatório']);
  fireEvent.change(screen.getByLabelText('Montagem de modulo · 1º Turno'),{target:{value:'120'}});
  const remove=()=>{openOptions('Montagem de modulo · Embalagem');fireEvent.click(screen.getByRole('button',{name:'Remover Montagem de modulo · Embalagem do relatório'}));};
  remove();
  expect(screen.queryByLabelText('Montagem de modulo · 1º Turno')).not.toBeInTheDocument();
  const [message,options]=mocks.toast.info.mock.calls.at(-1);
  expect(message).toBe('Montagem de modulo saiu do relatório.');
  expect(options.description).toContain('Tinha 120 peças');
  act(()=>options.action.onClick());
  expect(screen.getByLabelText('Montagem de modulo · 1º Turno')).toHaveValue(120);
  act(()=>options.action.onClick()); // Desfazer duas vezes não duplica a linha.
  expect(screen.getAllByLabelText('Montagem de modulo · 1º Turno')).toHaveLength(1);
  remove();
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  const saved=mocks.command.mock.calls.find(([args])=>args.report)[0].report;
  expect(saved.rows.some(row=>row.label==='Montagem de modulo')).toBe(false);
  expect(saved.rows.some(row=>row.key==='emb')).toBe(true);
 });
 it('quem só consulta não vê o botão de remover',async()=>{
  mocks.write=false;
  const report=newDailyReport('2026-10-21',cells);
  report.rows.push({key:'custom-11111111-1111-4111-8111-111111111111',label:'Montagem de modulo',section:'Embalagem',unit:'pieces',kind:'production',cell_id:'emb',machine_id:null,values:{},total:''});
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),report,revision:1}));
  renderPanel();
  expect(await screen.findByLabelText('Montagem de modulo · 1º Turno')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/do relatório$/})).not.toBeInTheDocument();
 });
});

describe('máquina ou posto digitado no relatório',()=>{
 const add=(name)=>{
  fireEvent.change(screen.getByLabelText('Outra célula para apontamento manual'),{target:{value:'emb'}});
  fireEvent.change(screen.getByLabelText('Máquina para apontamento manual'),{target:{value:'nova'}});
  fireEvent.change(screen.getByLabelText('Nome da nova máquina ou posto'),{target:{value:name}});
  fireEvent.click(screen.getByRole('button',{name:'Adicionar linha'}));
 };
 it('entra com o nome digitado, sem repetir, e é salva para registrar em Células e máquinas',async()=>{
  renderPanel();await screen.findByLabelText('Outra célula para apontamento manual');
  add('');expect(mocks.toast.info).toHaveBeenLastCalledWith('Digite o nome da máquina ou do posto.');
  add('  Seladora   nova ');
  fireEvent.change(await screen.findByLabelText('Seladora nova · 1º Turno'),{target:{value:'30'}});
  add('SELADORA NOVA');expect(mocks.toast.info).toHaveBeenLastCalledWith('SELADORA NOVA já está neste relatório.');
  expect(screen.getAllByLabelText('Seladora nova · 1º Turno')).toHaveLength(1);
  openOptions('Seladora nova · Embalagem');
  expect(screen.getByText(/Seladora nova ainda não está no cadastro/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  const row=mocks.command.mock.calls.find(([args])=>args.report)[0].report.rows.find(item=>item.label==='Seladora nova');
  expect(row).toMatchObject({section:'Embalagem',cell_id:'emb',machine_id:null,kind:'production',values:{'1º Turno':'30'}});
  expect(row.key).toMatch(/^custom-[0-9a-f-]{36}$/);
 });
 it('digitar o nome de uma máquina que já está no cadastro usa a do cadastro',async()=>{
  const original=mocks.command.getMockImplementation();
  mocks.command.mockImplementation(async args=>({...await original(args),machines:[{id:'sel',name:'Seladora',cell_name:'Embalagem',metric_unit:'pieces'},{id:'pro',name:'Projepack',cell_name:'Embalagem',metric_unit:'pieces'}]}));
  renderPanel();await screen.findByLabelText('Outra célula para apontamento manual');add('seladora');
  expect(await screen.findByLabelText('Seladora · 1º Turno')).toBeInTheDocument();
  openOptions('Seladora · Embalagem');
  expect(screen.getByLabelText('Máquina de Seladora · Embalagem')).toHaveValue('sel');
 });
 it('a ausência também pede o "⋯" antes de excluir e pode ser desfeita',async()=>{
  const original=mocks.command.getMockImplementation(),saved=newDailyReport('2026-10-21',cells);
  saved.absences=[{id:'a1',employee_id:'ana',name:'Ana Souza',cell_name:'Embalagem',shift:'1º Turno',type:'falta',reason:'Motivo informado',revision:1}];
  mocks.command.mockImplementation(async args=>({...await original(args),report:args.report||saved,revision:1}));
  renderPanel();await screen.findByRole('button',{name:'Editar ausência de Ana Souza'});
  expect(screen.getByRole('button',{name:'Excluir registro de Ana Souza'}).closest('details').open).toBe(false);
  openOptions('ausência de Ana Souza');
  fireEvent.click(screen.getByRole('button',{name:'Excluir registro de Ana Souza'}));
  expect(screen.queryByRole('button',{name:'Editar ausência de Ana Souza'})).not.toBeInTheDocument();
  act(()=>mocks.toast.info.mock.calls.at(-1)[1].action.onClick());
  fireEvent.click(screen.getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(mocks.command.mock.calls.some(([args])=>args.report)).toBe(true));
  const sent=mocks.command.mock.calls.find(([args])=>args.report)[0].report;
  expect(sent.absences.map(item=>item.id)).toEqual(['a1']);expect(sent.removed_absences||[]).toEqual([]);
 });
});

describe('enviar o relatório pelo celular',()=>{
 const original=window.matchMedia,scroll=HTMLElement.prototype.scrollIntoView;
 beforeEach(()=>{window.matchMedia=query=>({matches:/max-width:\s*600px/.test(query),media:query,addEventListener:()=>{},removeEventListener:()=>{}});});
 afterEach(()=>{window.matchMedia=original;HTMLElement.prototype.scrollIntoView=scroll;});
 it('gerar leva ao alto da tela, com compartilhar e copiar antes de tudo, e voltar reabre o formulário',async()=>{
  const scrolled=vi.fn();HTMLElement.prototype.scrollIntoView=function(options){scrolled(this.className,options);};
  const writeText=vi.fn(async()=>{});Object.defineProperty(navigator,'clipboard',{value:{writeText},configurable:true});
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Peças embaladas · 1º Turno'),{target:{value:'120'}});
  fireEvent.click(screen.getByRole('button',{name:'Gerar relatório'}));
  expect(scrolled).toHaveBeenCalledWith(expect.stringContaining('manual-block2'),{block:'start'});
  const card=screen.getByLabelText('Enviar a mensagem');
  expect(within(card).getAllByRole('button').map(button=>button.textContent)).toEqual(['Salvar','Compartilhar','Copiar mensagem']);
  // A mensagem já está aberta para conferir; o formulário e o rodapé de preencher saem da frente.
  expect(screen.getByLabelText('Prévia do relatório manual')).toHaveTextContent('Peças embaladas');
  expect(screen.queryByRole('button',{name:'Gerar relatório'})).not.toBeInTheDocument();
  fireEvent.click(within(card).getByRole('button',{name:'Copiar mensagem'}));
  await waitFor(()=>expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Peças embaladas')));
  fireEvent.click(screen.getByRole('button',{name:'Voltar e editar'}));
  expect(screen.getByLabelText('Peças embaladas · 1º Turno')).toHaveValue(120);
  expect(screen.getByRole('tab',{name:/Preencher/})).toHaveAttribute('aria-selected','true');
 });
 it('depois de salvar, a tela de envio diz que está salvo e deixa só compartilhar e copiar',async()=>{
  renderPanel();
  fireEvent.change(await screen.findByLabelText('Peças embaladas · 1º Turno'),{target:{value:'120'}});
  fireEvent.click(screen.getByRole('tab',{name:/Conferir e enviar/}));
  const card=await screen.findByLabelText('Enviar a mensagem');
  expect(card).toHaveTextContent('Ainda não salvo');
  fireEvent.click(within(card).getByRole('button',{name:'Salvar / atualizar relatório'}));
  await waitFor(()=>expect(card).toHaveTextContent('Relatório salvo. É só enviar.'));
  expect(within(card).getAllByRole('button').map(button=>button.textContent)).toEqual(['Compartilhar','Copiar mensagem']);
 });
});
