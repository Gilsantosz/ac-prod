import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import PeopleRecordEditor from './PeopleRecordEditor';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'sector', name: 'LSM', cells: [{ id: 'c', name: 'Embalagem' }] }) }));
vi.mock('./PeopleResourceSelector', () => ({ default: () => null }));

const data = {
  employees: [{ id: 'a', name: 'Ana Souza', corporate_id: '00123' }, { id: 'b', name: 'Bruno Lima', corporate_id: '00456' }, { id: 'x', name: 'Carlos Saiu' }],
  employments: [{ id: 'ea', employee_id: 'a', status: 'active' }, { id: 'eb', employee_id: 'b', status: 'active' }, { id: 'ex', employee_id: 'x', status: 'terminated' }],
  cells: [{ id: 'c', name: 'Embalagem' }],
  allocations: [{ id: 'al', employee_id: 'a', employment_id: 'ea', cell_id: 'c', shift: '2º Turno', valid_from: '2026-01-01' }],
  schedules: [{ id: 'sa', employee_id: 'a', employment_id: 'ea', work_date: '2026-12-14', starts_at: '2026-12-14T17:00:00Z', ends_at: '2026-12-15T01:45:00Z' }],
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const open = (props = {}) => {
  const command = vi.fn().mockResolvedValue({}), close = vi.fn();
  render(<PeopleRecordEditor entity="absence" workspace={{ data, command }} onClose={close} {...props} />);
  return { command, close };
};

describe('modal Registrar ausência', () => {
  it('shows the new title, filters people and hides ended employments', () => {
    open();
    expect(screen.getByRole('heading', { name: 'Registrar ausência' })).toBeInTheDocument();
    expect(screen.getByText('Setor LSM · horários de Brasília · campos com * são obrigatórios.')).toBeInTheDocument();
    const select = screen.getByLabelText('Colaborador e vínculo *');
    expect(select).not.toHaveTextContent('Carlos Saiu');
    fill('Filtrar colaboradores', '00456');
    expect(select).toHaveTextContent('Bruno Lima');
    expect(select).not.toHaveTextContent('Ana Souza');
  });

  it('shows the selected person, fills the day schedule and saves with the existing payload', async () => {
    const { command, close } = open();
    fill('Colaborador e vínculo *', 'ea');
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
    fill('Colaborador e vínculo *', 'eb');
    fill('Início da ausência *', '2026-10-21T08:00');
    expect(screen.getByText('Em aberto até o encerramento')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: /Em aberto/ }));
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar ausência' }).closest('form'));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload).toMatchObject({ type: 'afastamento', status: 'open', ends_at: null });
  });

  it('keeps the modal open and clears person and dates with "Salvar e registrar outra"', async () => {
    const { command, close } = open();
    fill('Colaborador e vínculo *', 'eb');
    fill('Início da ausência *', '2026-12-14T08:00');
    fill('Fim da ausência *', '2026-12-14T16:00');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar e registrar outra' }));
    await screen.findByText('Ausência salva. Preencha a próxima.');
    expect(command).toHaveBeenCalledOnce();
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Colaborador e vínculo *')).toHaveValue('');
    expect(screen.getByLabelText('Início da ausência *')).toHaveValue('');
  });

  it('edits an existing record without the repeat button', () => {
    open({ record: { id: 'r1', employment_id: 'ea', type: 'afastamento', status: 'confirmed', starts_at: '2026-10-21T11:00:00Z', revision: 2 } });
    expect(screen.getByRole('heading', { name: 'Editar ausência' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Salvar e registrar outra' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Afastamento/ })).toBeChecked();
  });
});
