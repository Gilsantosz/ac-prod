import { beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ command: vi.fn(), goals: [], sync: vi.fn() }));
vi.mock('@/lib/manualReportImageText', () => ({ readManualReportImage: vi.fn() }));
vi.mock('@/lib/manualDailyReportService', () => ({ manualReportCommand: mocks.command, reportRequestId: () => crypto.randomUUID() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'actor', name: 'Gil', permission_version: 'v1' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', name: 'LSM', accountId: 'actor', generation: 1 }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('@/components/reports/ExportReportMenu', () => ({ default: () => null }));
vi.mock('@/lib/manualReportOccurrence', async (importOriginal) => ({ ...await importOriginal(), syncManualReportNotes: mocks.sync }));
vi.mock('@/lib/machineGoals', async (importOriginal) => ({ ...await importOriginal(), fetchMachineGoals: async () => mocks.goals }));
import Panel from './ManualDailyReportPanel';

const cells = [{ id: 'bordo', name: 'Bordo' }, { id: 'corte', name: 'Corte' }, { id: 'emb', name: 'Embalagem' }];
const machines = [{ id: 'm-h1', name: 'Homag 1', cell_name: 'Bordo', metric_unit: 'metros', active: true }, { id: 'm-x', name: 'Outra', cell_name: 'Bordo', metric_unit: 'metros', active: true }];
const goal = (shift, target, capacity, nominal_capacity) => ({ id: shift, date: '2026-10-01', shift, machine_id: 'm-h1', cell_name: 'Bordo', metric_unit: 'meters', target, capacity, nominal_capacity, updated_at: '2026-10-01' });
function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<MemoryRouter><QueryClientProvider client={client}><Panel date="2026-10-21" onDateChange={vi.fn()} goalsReady={false} /></QueryClientProvider></MemoryRouter>);
}
beforeEach(() => {
  localStorage.clear();
  mocks.goals = [goal('1º Turno', 900, 1000, 1200), goal('2º Turno', 800, 900, 1100)];
  mocks.command.mockReset(); mocks.sync.mockReset().mockResolvedValue({ saved: true });
  mocks.command.mockImplementation(async (args) => ({ sector_id: 'lsm', date: args.date, revision: args.report ? args.expectedRevision + 1 : 0, report: args.report || null, can_write: true, cells, machines,
    people: [], leaves: [], preferences: {}, supervisors: [{ id: 'p1', name: 'Gildemar Pereira Santos' }, { id: 'p2', name: 'Jader Sebastião' }], supervisor_defaults: {} }));
});

describe('relatório manual ligado às máquinas cadastradas', () => {
  it('mostra a meta e as capacidades da máquina na linha e grava o vínculo ao salvar', async () => {
    renderPanel();
    const input = await screen.findByLabelText('Homag 1 · Coladeira');
    const row = input.closest('tr');
    await waitFor(() => expect(within(row).getByText('1.700')).toBeInTheDocument());
    expect(within(row).getByLabelText('Capacidade de Homag 1')).toHaveTextContent('Cap. nominal 2.300 · real 1.900');
    expect(within(row).getByLabelText('Máquina de Homag 1 · Coladeira')).toHaveValue('m-h1');
    fireEvent.change(input, { target: { value: '850' } });
    expect(within(row).getByText('50%')).toBeInTheDocument();
    const homag2 = screen.getByLabelText('Homag 2 · Coladeira').closest('tr');
    expect(within(homag2).getByLabelText('Máquina de Homag 2 · Coladeira')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar / atualizar relatório' }));
    await waitFor(() => expect(mocks.command).toHaveBeenCalledWith(expect.objectContaining({ report: expect.any(Object) })));
    const saved = mocks.command.mock.calls.find(([args]) => args.report)[0].report;
    expect(saved.rows.find((item) => item.label === 'Homag 1').machine_id).toBe('m-h1');
    expect(saved.rows.find((item) => item.label === 'Homag 2').machine_id).toBeUndefined();
  });

  it('escolhe o supervisor entre os cadastrados, aceita nome digitado e ajusta cada turno', async () => {
    renderPanel();
    const supervisor = await screen.findByLabelText('Supervisor do relatório manual');
    fireEvent.focus(supervisor);
    fireEvent.mouseDown(screen.getAllByRole('option', { name: 'Gildemar Pereira Santos' })[0]);
    expect(supervisor).toHaveValue('Gildemar Pereira Santos');
    const second = screen.getByLabelText('Supervisor do 2º Turno');
    fireEvent.change(second, { target: { value: 'jad' } });
    const list = screen.getByRole('listbox', { name: 'Responsáveis cadastrados · Supervisor do 2º Turno' });
    expect(within(list).getByRole('option', { name: 'Jader Sebastião' })).toBeVisible();
    expect(within(list).queryByRole('option', { name: 'Gildemar Pereira Santos' })).toBeNull();
    fireEvent.mouseDown(within(list).getByRole('option', { name: 'Jader Sebastião' }));
    expect(second).toHaveValue('Jader Sebastião');
    fireEvent.change(screen.getByLabelText('Supervisor do 3º Turno'), { target: { value: 'Supervisor terceirizado' } });
    expect(screen.getByLabelText('Supervisor do 3º Turno')).toHaveValue('Supervisor terceirizado');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar / atualizar relatório' }));
    await waitFor(() => expect(mocks.command.mock.calls.some(([args]) => args.report)).toBe(true));
    expect(mocks.command.mock.calls.find(([args]) => args.report)[0].report.supervisors).toEqual({ '1º Turno': 'Gildemar Pereira Santos', '2º Turno': 'Jader Sebastião', '3º Turno': 'Supervisor terceirizado' });
  });
  it('transforma as observações em ocorrência da célula escolhida depois de salvar', async () => {
    renderPanel();
    const notes = await screen.findByLabelText('Observações do relatório manual');
    expect(screen.getByLabelText('Célula da ocorrência das observações')).toHaveValue('');
    fireEvent.change(notes, { target: { value: 'Falta de fita de borda no 2º turno' } });
    expect(screen.getByLabelText('Célula da ocorrência das observações')).toHaveValue('Embalagem');
    fireEvent.change(screen.getByLabelText('Célula da ocorrência das observações'), { target: { value: 'Bordo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar / atualizar relatório' }));
    await waitFor(() => expect(mocks.sync).toHaveBeenCalled());
    const { report } = mocks.sync.mock.calls[0][0];
    expect(report.notes).toBe('Falta de fita de borda no 2º turno');
    expect(report.notesOccurrence).toEqual({ id: expect.any(String), cell: 'Bordo' });
  });
});

describe('relatório manual de um setor com as próprias máquinas', () => {
  const csCells = [{ id: 'col', name: 'Coladeira' }, { id: 'cut', name: 'Corte ‹CS›' }, { id: 'emb', name: 'Embalagem ‹CS›' }];
  const csMachines = [{ id: '00000000-0000-4000-8000-000000000001', name: 'Seccionadora 01', cell_name: 'Corte ‹CS›', metric_unit: 'chapas' },
    { id: '00000000-0000-4000-8000-000000000002', name: 'Coladeira 01', cell_name: 'Coladeira', metric_unit: 'metros' },
    { id: '00000000-0000-4000-8000-000000000003', name: 'Embalagem de Capas', cell_name: 'Embalagem ‹CS›', metric_unit: 'volumes' }];
  const person = { employee_id: 'e1', name: 'Pessoa de Teste', cell_name: 'Embalagem ‹CS›', cells: ['Embalagem ‹CS›'], shift: '1º Turno' };
  const answer = (extra) => async (args) => ({ sector_id: 'cs', date: args.date, revision: args.report ? 1 : 0, report: args.report || null, can_write: true, fixed_rows: false,
    cells: csCells, machines: csMachines, people: [person], leaves: [], preferences: {}, supervisors: [], supervisor_defaults: {}, ...extra });

  it('mostra só as máquinas do setor, sem a marca interna, e grava na célula certa', async () => {
    mocks.goals = []; mocks.command.mockImplementation(answer());
    const { container } = renderPanel();
    const cut = await screen.findByLabelText('Seccionadora 01 · Corte');
    expect(screen.getByLabelText('Coladeira 01 · Coladeira')).toBeInTheDocument();
    expect(screen.queryByLabelText('Homag 1 · Coladeira')).toBeNull();
    expect(screen.queryByText('Padrão da Linha Evidência')).toBeNull();
    expect(container.textContent).not.toContain('‹');
    const areas = [...screen.getByLabelText('Célula das ausências').options].map((option) => option.textContent);
    expect(areas).toEqual(['Todas as células e áreas', 'Coladeira', 'Corte', 'Embalagem']);
    fireEvent.change(cut, { target: { value: '120' } });
    fireEvent.change(screen.getByLabelText('Embalagem de Capas · 1º Turno'), { target: { value: '35' } });
    fireEvent.click(screen.getByLabelText('Pessoa de Teste'));
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar selecionados (1)' }));
    fireEvent.change(screen.getByLabelText('Justificativa de Pessoa de Teste'), { target: { value: 'Sem justificativa' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar / atualizar relatório' }));
    await waitFor(() => expect(mocks.command.mock.calls.some(([args]) => args.report)).toBe(true));
    const saved = mocks.command.mock.calls.find(([args]) => args.report)[0].report;
    expect(saved.rows).toHaveLength(3);
    expect(saved.rows.find((row) => row.label === 'Seccionadora 01')).toMatchObject({ cell_id: 'cut', machine_id: csMachines[0].id, unit: 'sheets', values: { '1º Turno': '120' } });
    expect(saved.absences).toEqual([expect.objectContaining({ name: 'Pessoa de Teste', cell_name: 'Embalagem ‹CS›', type: 'falta' })]);
  });

  it('sem célula cadastrada, explica onde cadastrar em vez de mostrar as máquinas do LSM', async () => {
    mocks.goals = []; mocks.command.mockImplementation(answer({ cells: [], machines: [], people: [] }));
    renderPanel();
    expect(await screen.findByText(/ainda não tem célula ou máquina cadastrada/)).toBeInTheDocument();
    expect(screen.queryByText('Homag 1')).toBeNull();
  });
});
