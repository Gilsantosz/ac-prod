import { cleanup, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, it, expect, vi } from 'vitest';
import PeopleRecordEditor from './PeopleRecordEditor';

vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async original => ({ ...await original(), getWorkspaceContext: () => ({ id: 'sector', name: 'LSM', cells: [] }) }));
vi.mock('./PeopleResourceSelector', () => ({ default: () => null }));
const store = vi.hoisted(() => ({ fetchTimeBank: vi.fn() }));
vi.mock('@/lib/timecard/timecardStore', () => store);

const data = {
  employees: [{ id: 'a', name: 'Ana Souza', corporate_id: '00123' }, { id: 'b', name: 'Bruno Lima', corporate_id: '00456' }],
  employments: [{ id: 'ea', employee_id: 'a', status: 'active' }, { id: 'eb', employee_id: 'b', status: 'active' }],
  cells: [{ id: 'c', name: 'Embalagem' }],
  allocations: [{ id: 'al', employee_id: 'a', employment_id: 'ea', cell_id: 'c', shift: '1º Turno', valid_from: '2026-01-01' }],
  schedules: [],
};
const bank = { import: { id: 'i', loaded_on: '2026-12-21' }, links: {}, cards: [{ id: '123', code: '123', name: 'ANA SOUZA', balance: 720, as_of: '2026-12-20' }],
  launches: [{ id: 'l1', employee_id: 'a', type: 'falta_parcial', day: '2026-12-21', minutes: 60 }] };
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const open = (props = {}) => {
  const command = vi.fn().mockResolvedValue({}), close = vi.fn();
  render(<PeopleRecordEditor entity="absence" workspace={{ data, command }} onClose={close} {...props} />);
  return { command, close };
};
const choose = name => fireEvent.click(screen.getByRole('radio', { name }));
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Salvar ausência' }));
const pick = name => fireEvent.click(screen.getByRole('option', { name }));

describe('ausência por banco de horas', () => {
  beforeEach(() => { store.fetchTimeBank.mockReset().mockResolvedValue(bank); });

  it('shows the balance, suggests the hours of the shift and saves them with the absence', async () => {
    const { command, close } = open();
    expect(store.fetchTimeBank).not.toHaveBeenCalled();
    choose(/Banco de horas/);
    expect(screen.getByRole('radio', { name: 'Turno inteiro' })).toBeChecked();
    expect(await screen.findByText('Escolha o colaborador para ver o saldo.')).toBeInTheDocument();
    pick(/Ana Souza/);
    fill('Início da ausência *', '2026-12-22T06:00');
    fill('Fim da ausência *', '2026-12-22T14:45');
    const panel = screen.getByRole('region', { name: 'Banco de horas' });
    // 12:00 da folha − 1:00 já abatida = 11:00; este lançamento leva 8:00.
    expect(panel).toHaveTextContent('Saldo disponível+11:00 h');
    expect(panel).toHaveTextContent('Folha +12:00 h · 1 abatimento(s) depois: −1:00 h');
    expect(panel).toHaveTextContent('Este lançamento−8:00 h');
    expect(panel).toHaveTextContent('Saldo depois+3:00 h');
    expect(screen.getByLabelText('Horas a abater *')).toHaveAttribute('placeholder', '8:00');
    save();
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload).toMatchObject({ employment_id: 'ea', type: 'falta', time_bank_minutes: 480 });
  });

  it('takes part of the shift, typed hours and warns about a negative balance without blocking', async () => {
    const { command, close } = open();
    choose(/Banco de horas/); choose('Parte do turno');
    pick(/Ana Souza/);
    fill('Início da ausência *', '2026-12-22T00:00');
    fill('Fim da ausência *', '2026-12-23T00:00');
    fill('Horas a abater *', '30:00');
    save();
    expect((await screen.findAllByText('As horas a abater não podem passar do tempo da ausência.')).length).toBeGreaterThan(0);
    expect(command).not.toHaveBeenCalled();
    fill('Horas a abater *', '12h');
    expect(await screen.findByText(/O saldo fica negativo em 1:00 h/)).toBeInTheDocument();
    save();
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(command.mock.calls[0][0].payload).toMatchObject({ type: 'falta_parcial', time_bank_minutes: 720 });
  });

  it('never sends the field for an ordinary absence and clears it when the record stops being time bank', async () => {
    const plain = open();
    pick(/Bruno Lima/);
    fill('Início da ausência *', '2026-12-22T06:00'); fill('Fim da ausência *', '2026-12-22T14:45');
    save();
    await waitFor(() => expect(plain.close).toHaveBeenCalled());
    expect(plain.command.mock.calls[0][0].payload).not.toHaveProperty('time_bank_minutes');
    expect(store.fetchTimeBank).not.toHaveBeenCalled();
    cleanup();
    const record = { id: 'l1', employment_id: 'ea', employee_id: 'a', type: 'falta_parcial', status: 'confirmed', starts_at: '2026-12-21T09:00:00Z', ends_at: '2026-12-21T10:00:00Z', time_bank_minutes: 60, revision: 2 };
    const edit = open({ record });
    expect(screen.getByRole('radio', { name: /Banco de horas/ })).toBeChecked();
    expect(screen.getByLabelText('Horas a abater *')).toHaveValue('');
    // O próprio lançamento sai da conta ao editar.
    await waitFor(() => expect(screen.getByRole('region', { name: 'Banco de horas' })).toHaveTextContent('Saldo disponível+12:00 h'));
    choose(/Falta parcial/);
    save();
    await waitFor(() => expect(edit.close).toHaveBeenCalled());
    expect(edit.command.mock.calls[0][0].payload).toMatchObject({ type: 'falta_parcial', time_bank_minutes: null });
  });

  it('explains the day already in the sheet, the missing balance and the server without the function', async () => {
    open();
    choose(/Banco de horas/);
    pick(/Ana Souza/);
    fill('Início da ausência *', '2026-12-18T06:00'); fill('Fim da ausência *', '2026-12-18T14:45');
    expect(await screen.findByText(/Este dia já está na folha carregada \(até 20\/12\/2026\)/)).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Banco de horas' })).toHaveTextContent('Saldo depois+11:00 h');
    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }));
    pick(/Bruno Lima/);
    expect(screen.getByText(/não traz saldo para esta pessoa/)).toBeInTheDocument();
    cleanup();
    store.fetchTimeBank.mockRejectedValue(Object.assign(new Error('O lançamento por banco de horas ainda não está disponível neste servidor.'), { code: 'TIME_BANK_UNAVAILABLE' }));
    open();
    choose(/Banco de horas/);
    expect(await screen.findByText(/ainda não está disponível neste servidor\. Registre como falta por enquanto\./)).toBeInTheDocument();
  });

  it('keeps the option for the next person with "Salvar e registrar outra"', async () => {
    const { command, close } = open();
    choose(/Banco de horas/);
    pick(/Ana Souza/);
    fill('Início da ausência *', '2026-12-22T06:00'); fill('Fim da ausência *', '2026-12-22T14:45');
    fill('Horas a abater *', '6:00');
    fireEvent.click(screen.getByRole('button', { name: /registrar outra/ }));
    expect(await screen.findByText('Ausência salva. Preencha a próxima.')).toBeInTheDocument();
    expect(command.mock.calls[0][0].payload.time_bank_minutes).toBe(360);
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByRole('radio', { name: /Banco de horas/ })).toBeChecked();
    expect(screen.getByLabelText('Horas a abater *')).toHaveValue('');
  });
});
