import { beforeEach, describe, it, expect, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import TelegramReportControls from './TelegramReportControls';
const { invoke, state }=vi.hoisted(()=>({invoke:vi.fn(),state:{}}));
vi.mock('@/hooks/useSectors', () => ({ useSectors: () => ({ sectors: [] }) }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'supervisor' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector' }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({ activeCells: [] }) }));
vi.mock('@/hooks/useReportContacts', () => ({ useReportGroupMembers: () => ({ data: [], isSuccess: true }) }));
vi.mock('@/lib/reportAudience', () => ({ reportAudienceReadiness: () => ({ ready: true, known: true, pending: [] }) }));
vi.mock('@/lib/telegramReports', () => ({ telegramReportAction: invoke, telegramStatusLabels: {}, telegramErrorLabels: {REPORT_PREVIEW_SCOPE_EMPTY:'A seleção da página não tem turnos ou células em comum com este envio.'} }));
beforeEach(()=>{
 Object.assign(state,{configured:true,capacityConfirmed:true,sector:{name:'LSM'},destinations:[],schedules:[],runs:[],restrictedSchedules:[{id:'broad',enabled:true,next_run_at:'2026-10-26T21:46:00Z',last_sent_at:'2026-10-25T21:50:00Z'}]});
 invoke.mockImplementation(async body=>body.action==='state'?state:{success:true,deliveries:[]});
});
describe('sector-wide Telegram status for a supervisor', () => {
  it('shows active automation without controls that would widen the supervisor scope', async () => {
    render(<QueryClientProvider client={new QueryClient()}><TelegramReportControls /></QueryClientProvider>);
    expect(await screen.findByText('Envio automático ativo')).toBeVisible();
    expect(screen.getByText(/Próximo envio:/)).toBeVisible();
    expect(screen.getByText(/Último envio aceito:/)).toBeVisible();
    expect(screen.queryByText(/Nenhum agendamento Telegram/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Preparar teste' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Editar envio' })).toBeNull();
  });
});
describe('manual Telegram preview scope',()=>{
 const schedule={id:'narrow',name:'Fechamento LSM',enabled:true,shift_filter:['2º Turno'],cell_filter:['Capas Fechadas','Embalagem','Furação ']};
 const renderManual=filters=>{
  state.schedules=[schedule];state.restrictedSchedules=[];
  render(<QueryClientProvider client={new QueryClient()}><TelegramReportControls manualFilters={{date:'2026-10-23',...filters}}/></QueryClientProvider>);
 };
 it('explains the effective scope and submits only the common shifts and cells',async()=>{
  renderManual({shift:['1º Turno','2º Turno','3º Turno'],cell:['Corte','Embalagem','Furação']});
  const button=await screen.findByRole('button',{name:'Prévia deste resumo'});
  expect(screen.getByText(/Prévia da data selecionada · 2º Turno · Células: Embalagem, Furação/)).toBeVisible();
  fireEvent.click(button);
  await waitFor(()=>expect(invoke).toHaveBeenCalledWith({action:'preview',scheduleId:'narrow',date:'2026-10-23',shifts:['2º Turno'],cells:['Embalagem','Furação ']}));
  expect(invoke.mock.calls.some(([body])=>['save_schedule','send','toggle_schedule'].includes(body.action))).toBe(false);
 });
 it('blocks an unrelated shift rather than turning an empty intersection into every shift',async()=>{
  renderManual({shift:['1º Turno'],cell:[]});
  expect(await screen.findByRole('button',{name:'Prévia deste resumo'})).toBeDisabled();
  expect(screen.getByText(/A seleção da página não tem turnos ou células em comum/)).toBeVisible();
  expect(invoke.mock.calls.every(([body])=>body.action==='state')).toBe(true);
 });
});
