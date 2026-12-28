import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PeopleRecordEditor from './PeopleRecordEditor';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector', name: 'LSM', cells: [{ id: 'c', name: 'Embalagem' }] }) }));
vi.mock('./PeopleResourceSelector', () => ({ default: () => null }));
const sector = vi.hoisted(() => ({ rows: [], calls: 0 }));
vi.mock('@/lib/peopleAbsenceAnyoneService', () => ({ fetchSectorPeople: async () => { sector.calls += 1; return sector.rows; } }));

const data = {
  employees: [{ id: 'a', name: 'Ana Souza', corporate_id: '00123' }, { id: 'b', name: 'Bruno Lima', corporate_id: '00456' }, { id: 'x', name: 'Carlos Saiu' },
    { id: 'm', name: 'Marcelo Sem Vínculo', corporate_id: '00789', source: 'operator_directory', operator_id: 'op-m', source_details: { cell_name: 'Embalagem', shift: '2º Turno' } }],
  employments: [{ id: 'ea', employee_id: 'a', status: 'active' }, { id: 'eb', employee_id: 'b', status: 'active' }, { id: 'ex', employee_id: 'x', status: 'terminated' }],
  cells: [{ id: 'c', name: 'Embalagem' }],
  allocations: [{ id: 'al', employee_id: 'a', employment_id: 'ea', cell_id: 'c', shift: '2º Turno', valid_from: '2026-01-01' }],
  schedules: [{ id: 'sa', employee_id: 'a', employment_id: 'ea', work_date: '2026-12-14', starts_at: '2026-12-14T17:00:00Z', ends_at: '2026-12-15T01:45:00Z' }],
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const person = name => screen.getByRole('option', { name });
const pick = name => fireEvent.click(person(name));
const open = (props = {}, base = data) => {
  const command = vi.fn().mockResolvedValue({}), close = vi.fn();
  render(<PeopleRecordEditor entity="absence" workspace={{ data: base, command }} onClose={close} {...props} />);
  return { command, close };
};

describe('modal Registrar ausência', () => {
  it('shows the new title, filters people and hides ended employments', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Registrar ausência' })).toBeInTheDocument();
    expect(screen.getByText('Setor LSM · horários de Brasília · campos com * são obrigatórios.')).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Carlos Saiu/ })).not.toBeInTheDocument();
    fill('Colaborador *', '00456');
    expect(person(/Bruno Lima/)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /Ana Souza/ })).not.toBeInTheDocument();
    fill('Colaborador *', 'souza ana');
    expect(person(/Ana Souza/)).toHaveTextContent('Matrícula 00123 · Embalagem · 2º Turno');
  });

  it('lists a registered person without an employment link and saves both together', async () => {
    const { command, close } = open();
    pick(/Marcelo Sem Vínculo/);
    expect(screen.getByText('Matrícula 00789 · Embalagem · 2º Turno')).toBeInTheDocument();
    fill('Início da ausência *', '2026-12-14T08:00');
    fill('Fim da ausência *', '2026-12-14T16:00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ausência' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    const [request] = command.mock.calls[0];
    expect(request).toMatchObject({ entity: 'absence', operation: 'save_anyone', payload: { person: { employee_id: 'm' }, absence: { type: 'falta', starts_at: '2026-12-14T11:00:00.000Z' } } });
    expect(request.payload.absence).not.toHaveProperty('employment_id');
    expect(sector.calls).toBe(0);
  });

  it('launches someone who is not on the list by the typed name', async () => {
    const { command, close } = open();
    expect(screen.queryByRole('button', { name: /^Lançar “/ })).not.toBeInTheDocument();
    fill('Colaborador *', 'Ana Souza');
    expect(screen.queryByRole('button', { name: /^Lançar “/ })).not.toBeInTheDocument();
    // Um pedaço de nome que já acha alguém não vira cadastro novo por engano.
    fill('Colaborador *', 'bruno');
    expect(screen.queryByRole('button', { name: /^Lançar “/ })).not.toBeInTheDocument();
    fill('Colaborador *', 'Diego Avulso');
    expect(screen.getByText('Ninguém cadastrado com esse nome ou matrícula.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Lançar “Diego Avulso”/ }));
    expect(screen.getByLabelText('Nome completo *')).toHaveValue('Diego Avulso');
    fill('Matrícula', '00-321');
    fill('Célula', 'c');
    fill('Turno', '3º Turno');
    fireEvent.click(screen.getByRole('radio', { name: /Falta parcial/ }));
    fill('Início da ausência *', '2026-12-14T08:00');
    fill('Fim da ausência *', '2026-12-14T09:00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ausência' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload.person).toMatchObject({ unlisted: true, name: 'Diego Avulso', corporate_id: '00321', cell_id: 'c', shift: '3º Turno' });
  });

  it('finds the rest of the sector only for administrators and only when searching', async () => {
    sector.rows = [{ employee_id: 'a', name: 'Ana Souza' }, { employee_id: 'z', name: 'Zélia Outra Equipe', corporate_id: '00999', cell_name: 'Corte', shift: '1º Turno' }];
    sector.calls = 0;
    open({}, { ...data, permissions: { manage_supervisors: true } });
    expect(sector.calls).toBe(0);
    fill('Colaborador *', 'zelia');
    fireEvent.click(await screen.findByRole('option', { name: /Zélia Outra Equipe/ }));
    expect(sector.calls).toBe(1);
    expect(screen.getByText('Matrícula 00999 · Corte · 1º Turno')).toBeInTheDocument();
    expect(screen.getByText(/Fora da sua equipe/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }));
    expect(screen.getByLabelText('Colaborador *')).toHaveValue('');
  });

  it('uses the keyboard and never submits from the search', () => {
    const { command } = open();
    const search = screen.getByLabelText('Colaborador *');
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'ArrowDown' });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(screen.getByText('Bruno Lima')).toBeInTheDocument();
    expect(command).not.toHaveBeenCalled();
  });

  it('asks for the person before saving', async () => {
    const { command } = open();
    fill('Início da ausência *', '2026-12-14T08:00');
    fill('Fim da ausência *', '2026-12-14T16:00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ausência' }));
    expect(await screen.findByText('Escolha o colaborador na lista ou digite o nome de quem não está nela.')).toBeInTheDocument();
    expect(command).not.toHaveBeenCalled();
  });

  it('offers what the time card shows when correcting a record', () => {
    open({ record: { id: 'r1', employment_id: 'ea', type: 'falta', status: 'confirmed', starts_at: '2026-12-14T17:00:00Z', ends_at: '2026-12-15T01:45:00Z', revision: 1 },
      cardSuggestion: { type: 'falta_parcial', label: 'Atraso', starts_at: '2026-12-14T14:00', ends_at: '2026-12-14T15:10' } });
    expect(screen.queryByRole('button', { name: 'Trocar' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Usar o da folha' }));
    expect(screen.getByRole('radio', { name: /Falta parcial/ })).toBeChecked();
    expect(screen.getByLabelText('Fim da ausência *')).toHaveValue('2026-12-14T15:10');
  });

  it('shows the selected person, fills the day schedule and saves with the existing payload', async () => {
    const { command, close } = open();
    pick(/Ana Souza/);
    expect(screen.getByText('Matrícula 00123 · Embalagem · 2º Turno')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Falta parcial/ }));
    fill('Início da ausência *', '2026-12-14T15:00');
    fireEvent.click(screen.getByRole('button', { name: 'Usar 14:00–22:45' }));
    expect(screen.getByLabelText('Início da ausência *')).toHaveValue('2026-12-14T14:00');
    expect(screen.getByLabelText('Fim da ausência *')).toHaveValue('2026-12-14T22:45');
    expect(screen.getByText('8h45')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar ausência' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0]).toMatchObject({ entity: 'absence', operation: 'save', payload: { employment_id: 'ea', type: 'falta_parcial', status: 'confirmed', starts_at: '2026-12-14T17:00:00.000Z', ends_at: '2026-12-15T01:45:00.000Z' } });
  });

  it('asks for return dates only for a leave and allows it without an end', async () => {
    const { command, close } = open();
    expect(screen.queryByRole('region', { name: 'Retorno' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Afastamento/ }));
    expect(screen.getByRole('region', { name: 'Retorno' })).toBeInTheDocument();
    pick(/Bruno Lima/);
    fill('Início da ausência *', '2026-10-21T08:00');
    expect(screen.getByText('Em aberto até o encerramento')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Em aberto/ }));
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar ausência' }).closest('form'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload).toMatchObject({ type: 'afastamento', status: 'open', ends_at: null });
  });

  it('keeps the modal open and clears person and dates with "Salvar e registrar outra"', async () => {
    const { command, close } = open();
    pick(/Bruno Lima/);
    fill('Início da ausência *', '2026-12-14T08:00');
    fill('Fim da ausência *', '2026-12-14T16:00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e registrar outra' }));
    await screen.findByText('Ausência salva. Preencha a próxima.');
    expect(command).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Colaborador *')).toHaveValue('');
    expect(screen.getByLabelText('Início da ausência *')).toHaveValue('');
  });

  it('edits an existing record without the repeat button', () => {
    open({ record: { id: 'r1', employment_id: 'ea', type: 'afastamento', status: 'confirmed', starts_at: '2026-10-21T11:00:00Z', revision: 2 } });
    expect(screen.getByRole('heading', { name: 'Editar ausência' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Salvar e registrar outra' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Afastamento/ })).toBeChecked();
  });
});
