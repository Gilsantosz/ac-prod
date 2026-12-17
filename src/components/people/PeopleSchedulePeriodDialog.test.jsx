import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const commands = vi.hoisted(() => ({ calls: [], fail: null }));
vi.mock('@/lib/peopleWorkspaceService', () => ({
  executePeopleCommand: vi.fn(async (request) => {
    commands.calls.push(request);
    const problem = commands.fail?.(request);
    if (problem) throw Object.assign(new Error('Este colaborador já tem jornada nesse horário.'), { code: 'P0001', cause: { message: problem } });
    return { records: request.payload.records || [request.payload] };
  }),
}));
vi.mock('@/lib/peopleRefresh', () => ({ refreshPeopleAfterSave: vi.fn(async () => {}) }));
const capacity = vi.hoisted(() => ({ templates: [] }));
vi.mock('@/lib/capacityEngineService', () => ({ fetchCapacitySetupState: vi.fn(async () => ({ shift_templates: capacity.templates })) }));

import PeopleSchedulePeriodDialog from './PeopleSchedulePeriodDialog';

const data = {
  permissions: { manage_schedules: true },
  employees: [{ id: 'p1', name: 'Ana Teste' }, { id: 'p2', name: 'Bruno Exemplo' }, { id: 'p3', name: 'Carla Modelo' }],
  employments: [
    { id: 'e1', employee_id: 'p1', status: 'active', admission_date: '2020-01-01' },
    { id: 'e2', employee_id: 'p2', status: 'active', admission_date: '2020-01-01' },
    { id: 'e3', employee_id: 'p3', status: 'active', admission_date: '2020-01-01' },
  ],
  calendars: [],
  allocations: [
    { id: 'a1', employment_id: 'e1', employee_id: 'p1', cell_id: 'c1', cell_name: 'Montagem', shift: '2º Turno', valid_from: '2026-01-01', allocation_fraction: 1 },
    { id: 'a2', employment_id: 'e2', employee_id: 'p2', cell_id: 'c1', cell_name: 'Montagem', shift: '2º Turno', valid_from: '2026-01-01', allocation_fraction: 1 },
    { id: 'a3', employment_id: 'e3', employee_id: 'p3', cell_id: 'c2', cell_name: 'Pintura', shift: '1º Turno', valid_from: '2026-01-01', allocation_fraction: 1 },
  ],
  schedules: [],
};

function renderDialog(extra = {}) {
  const workspace = { data, scope: { id: 'setor', generation: 1 }, refetch: vi.fn() };
  const onClose = vi.fn();
  render(
    <QueryClientProvider client={new QueryClient()}>
      <PeopleSchedulePeriodDialog workspace={workspace} range={{ from: '2026-12-01', to: '2026-12-04' }} initialShift="2º Turno" onClose={onClose} {...extra} />
    </QueryClientProvider>,
  );
  return { workspace, onClose };
}

describe('PeopleSchedulePeriodDialog', () => {
  beforeEach(() => { commands.calls = []; commands.fail = null; capacity.templates = []; });

  it('mostra a prévia e cadastra um lote por dia', async () => {
    const user = userEvent.setup();
    const { workspace } = renderDialog();
    expect(screen.getByText('Colaboradores alocados no 2º Turno')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Ana Teste/ })).toBeChecked();
    expect(screen.queryByText('Carla Modelo')).not.toBeInTheDocument();
    const preview = screen.getByRole('region', { name: 'Prévia' });
    expect(within(preview).getByText('8 jornada(s)')).toBeInTheDocument();
    expect(preview).toHaveTextContent('em 4 dia(s) · 64 h previstas');

    await user.click(screen.getByRole('button', { name: 'Cadastrar 8 jornada(s)' }));
    await screen.findByText('8 jornada(s) cadastrada(s)');
    expect(commands.calls).toHaveLength(4);
    expect(commands.calls.map((call) => [call.operation, call.payload.records[0].work_date, call.payload.records.length])).toEqual([
      ['bulk_create', '2026-12-01', 2], ['bulk_create', '2026-12-02', 2], ['bulk_create', '2026-12-03', 2], ['bulk_create', '2026-12-04', 2],
    ]);
    expect(commands.calls[0]).toMatchObject({ entity: 'schedule', sectorId: 'setor', generation: 1 });
    expect(workspace.refetch).toHaveBeenCalled();
  });

  it('ajusta horário e dias e recalcula a prévia', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.click(screen.getByRole('button', { name: 'quarta' }));
    await user.click(screen.getByRole('checkbox', { name: /Bruno Exemplo/ }));
    const preview = screen.getByRole('region', { name: 'Prévia' });
    expect(preview).toHaveTextContent('3 jornada(s) para 1 colaborador(es) em 3 dia(s)');
    await user.click(screen.getByRole('button', { name: 'Nenhum' }));
    expect(preview).toHaveTextContent('Selecione pelo menos um colaborador.');
    expect(screen.getByRole('button', { name: 'Cadastrar jornadas' })).toBeDisabled();
  });

  it('quando um colaborador tem conflito, salva os outros e lista o problema', async () => {
    const user = userEvent.setup();
    commands.fail = (request) => (request.payload.records?.length > 1 && request.payload.records[0].work_date === '2026-12-02') || (request.operation === 'save' && request.payload.employment_id === 'e2')
      ? 'HR_PERSON_DOUBLE_BOOKED' : null;
    renderDialog();
    await user.click(screen.getByRole('button', { name: 'Cadastrar 8 jornada(s)' }));
    await screen.findByText('7 jornada(s) cadastrada(s)');
    expect(screen.getByText('1 problema(s) para conferir.')).toBeInTheDocument();
    expect(screen.getByText('Bruno Exemplo')).toBeInTheDocument();
    expect(commands.calls.filter((call) => call.operation === 'save').map((call) => call.payload.employment_id)).toEqual(['e1', 'e2']);
  });

  it('troca de turno sugere o horário padrão e outra equipe', async () => {
    const user = userEvent.setup();
    renderDialog();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Turno' }), '1º Turno');
    expect(screen.getByLabelText('Entrada')).toHaveValue('06:00');
    expect(screen.getByLabelText('Saída')).toHaveValue('14:45');
    expect(screen.getByRole('checkbox', { name: /Carla Modelo/ })).toBeChecked();
    expect(screen.queryByText('Ana Teste')).not.toBeInTheDocument();
  });
  it('aplica o turno configurado na Capacidade: dias, horário e pausa', async () => {
    capacity.templates = [{ code: 'T2', starts: '14:15:00', ends: '23:00:00', breaks: [{ minutes: 45 }], weekdays: [1, 2, 3, 4], active: true }];
    renderDialog();
    expect(await screen.findByText(/Turno T2 configurado na Capacidade/)).toBeInTheDocument();
    expect(screen.getByLabelText('Entrada')).toHaveValue('14:15');
    expect(screen.getByLabelText('Saída')).toHaveValue('23:00');
    expect(screen.getByLabelText('Início da pausa')).toHaveValue('19:30');
    expect(screen.getByLabelText('Fim da pausa')).toHaveValue('20:15');
    expect(screen.getByRole('button', { name: 'sexta' })).toHaveAttribute('aria-pressed', 'false');
    // 01 a 04/12 sem a sexta (04): 3 dias x 2 pessoas x 8 h.
    expect(screen.getByRole('region', { name: 'Prévia' })).toHaveTextContent('6 jornada(s) para 2 colaborador(es) em 3 dia(s) · 48 h previstas');
  });
});
