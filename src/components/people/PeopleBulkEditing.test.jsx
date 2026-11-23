import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PeopleRecordEditor from './PeopleRecordEditor';
import PeopleBulkVacationEditor from './PeopleBulkVacationEditor';
import PeopleVacationStatus from './PeopleVacationStatus';
const mocks = vi.hoisted(() => ({ bulk: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/peopleBulkService', () => ({ savePeopleBulk: mocks.bulk }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector', cells: [{ id: 'c', name: 'Corte' }] }) }));
vi.mock('./PeopleResourceSelector', () => ({ default: () => <span>Capacidade compartilhada da célula</span> }));
const data = {
  employees: [{ id: 'a', name: 'Ana', source_details: { cell_name: 'Corte', shift: '1º Turno' } }, { id: 'b', name: 'Bia', source_details: { cell_name: 'Corte', shift: '1º Turno' } }],
  employments: [{ id: 'ea', employee_id: 'a', status: 'active' }, { id: 'eb', employee_id: 'b', status: 'active' }],
  cells: [{ id: 'c', name: 'Corte' }], allocations: ['a', 'b'].map(id => ({ id: `allocation-${id}`, employee_id: id, employment_id: `e${id}`, cell_id: 'c', shift: '1º Turno', valid_from: '2026-01-01' })),
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const selectPeople = () => { fireEvent.click(screen.getByRole('checkbox', { name: /^Ana/ })); fireEvent.click(screen.getByRole('checkbox', { name: /^Bia/ })); };
beforeEach(() => mocks.bulk.mockReset());
describe('group personnel registration', () => {
  it('creates allocations for two employments in one command with shared conditions', async () => {
    const command = vi.fn().mockResolvedValue({}), close = vi.fn();
    render(<PeopleRecordEditor entity="allocation" workspace={{ data, command }} onClose={close} />);
    fireEvent.click(screen.getByLabelText('Selecionar vários colaboradores')); selectPeople();
    fill('Célula *', 'c'); fill('Turno *', '1º Turno'); fill('Vigente desde *', '2026-12-01');
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command).toHaveBeenCalledOnce();
    expect(command.mock.calls[0][0]).toMatchObject({ entity: 'allocation', operation: 'bulk_create', payload: { records: [{ employment_id: 'ea', cell_id: 'c' }, { employment_id: 'eb', cell_id: 'c' }] } });
  });
  it('maps each schedule to its own allocation and keeps entered values after failure', async () => {
    const command = vi.fn().mockRejectedValue(new Error('Conflito na jornada de Bia'));
    render(<PeopleRecordEditor entity="schedule" workspace={{ data, command }} onClose={vi.fn()} />);
    fireEvent.click(screen.getByLabelText('Selecionar vários colaboradores')); selectPeople();
    fill('Célula *', 'c'); fill('Turno *', '1º Turno'); fill('Data operacional *', '2026-12-01');
    fill('Início da jornada *', '2026-12-01T06:00'); fill('Fim da jornada *', '2026-12-01T14:00');
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
    await screen.findByText('Conflito na jornada de Bia');
    expect(command.mock.calls[0][0].payload.records.map(row => row.allocation_id)).toEqual(['allocation-a', 'allocation-b']);
    expect(screen.getByLabelText('Data operacional *')).toHaveValue('2026-12-01');
  });
  it('saves a collective period atomically and preserves the request ID on retry', async () => {
    mocks.bulk.mockRejectedValueOnce(new Error('Rede indisponível')).mockResolvedValueOnce({ records: [{ id: 'saved' }] });
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><PeopleBulkVacationEditor workspace={{ data }} onClose={close} /></QueryClientProvider>);
    selectPeople(); fill('Primeiro dia de férias', '2026-12-01'); fill('Quantidade de dias corridos', '10');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamentos' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rede indisponível');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamentos' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(mocks.bulk.mock.calls[0][0].records.map(row => row.end_date)).toEqual(['2026-12-10', '2026-12-10']);
    expect(mocks.bulk.mock.calls[0][0].requestId).toBe(mocks.bulk.mock.calls[1][0].requestId);
    expect(screen.queryByRole('button', { name: 'Aprovar férias selecionadas' })).not.toBeInTheDocument();
  });
  it('uses individual dates and includes every selected colleague in the shared preview', async () => {
    mocks.bulk.mockResolvedValue({ records: [{ id: 'a' }, { id: 'b' }] });
    render(<QueryClientProvider client={new QueryClient()}><PeopleBulkVacationEditor workspace={{ data }} canApprove onClose={vi.fn()} /></QueryClientProvider>);
    selectPeople(); fireEvent.click(screen.getByLabelText('Datas por colaborador'));
    for (const [name, date] of [['Ana', '2026-12-01'], ['Bia', '2026-12-05']]) {
      const person = within(screen.getByRole('group', { name, exact: true }));
      fireEvent.change(person.getByLabelText('Primeiro dia de férias'), { target: { value: date } });
      fireEvent.change(person.getByLabelText('Quantidade de dias corridos'), { target: { value: '10' } });
    }
    fireEvent.click(screen.getByText('Prévia conjunta na equipe'));
    expect(screen.getAllByText(/0 de 2 disponíveis/)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar férias selecionadas' }));
    await waitFor(() => expect(mocks.bulk).toHaveBeenCalled());
    expect(mocks.bulk.mock.calls[0][0]).toMatchObject({ approve: true, records: [{ employee_id: 'a', start_date: '2026-12-01', end_date: '2026-12-10' }, { employee_id: 'b', start_date: '2026-12-05', end_date: '2026-12-14' }] });
  });
  it.each([
    ['approved', '2026-11-01', '2026-11-30', 'Em andamento', 'bg-sky-100'],
    ['approved', '2026-10-01', '2026-10-30', 'Concluída', 'bg-emerald-100'],
    ['approved', '2026-12-01', '2026-12-30', 'Aprovada', 'bg-orange-100'],
    ['draft', '2026-11-01', '2026-11-30', 'A aprovar', 'bg-yellow-100'],
  ])('shows date-aware vacation status %s %s', (status, start_date, end_date, label, color) => {
    render(<PeopleVacationStatus today="2026-11-22" row={{ status, start_date, end_date }} />);
    expect(screen.getByText(label)).toHaveClass(color);
  });
});

it('saves a group with planning overlaps and confirms success without resubmitting', async () => {
  const command = vi.fn().mockResolvedValue({ records: [{ id: 'new', planning_warnings: [{ code: 'HR_ALLOCATION_OVERLAP' }] }] });
  const close = vi.fn();
  render(<PeopleRecordEditor entity="allocation" workspace={{ data, command }} onClose={close} />);
  fireEvent.click(screen.getByLabelText('Selecionar vários colaboradores')); selectPeople();
  fill('Célula *', 'c'); fill('Turno *', '1º Turno'); fill('Vigente desde *', '2026-12-01');
  expect(screen.getByText('Sobreposição no planejamento · pode salvar')).toBeInTheDocument();
  fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
  await screen.findByText('Cadastro salvo com aviso de planejamento');
  expect(command).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Salvar cadastro' })).not.toBeInTheDocument();
  expect(screen.queryByText('Sobreposição no planejamento · pode salvar')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Concluir' }));
  expect(close).toHaveBeenCalledOnce();
});
it('edits a legacy shift and preserves a partial allocation', async () => {
  const command = vi.fn().mockResolvedValue({});
  render(<PeopleRecordEditor entity="allocation" record={{ id: 'old', employment_id: 'ea', cell_id: 'c', shift: '1', valid_from: '2026-01-01', allocation_fraction: 0.5, revision: 1 }} workspace={{ data, command }} onClose={vi.fn()} />);
  expect(screen.getByLabelText('Turno *')).toHaveValue('1º Turno');
  expect(screen.getByLabelText('Participação no turno (%)')).toHaveValue(50);
  fireEvent.submit(screen.getByRole('button', { name: 'Salvar cadastro' }).closest('form'));
  await waitFor(() => expect(command).toHaveBeenCalledOnce());
  expect(command.mock.calls[0][0].payload).toMatchObject({ allocation_fraction: 0.5, shift: '1º Turno' });
  expect(command.mock.calls[0][0].payload).not.toHaveProperty('allocation_percent');
});
