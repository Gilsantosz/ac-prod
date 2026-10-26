import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import PeopleControlVacationEditor from './PeopleControlVacationEditor';
const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/lib/peopleControlService', () => ({ savePeopleControlVacation: mocks.save }));
describe('vacation registration for operational control', () => {
  beforeEach(() => mocks.save.mockReset());
  it('saves ten sold days separately from twenty days of rest and restores that choice on edit', async () => {
    mocks.save.mockResolvedValueOnce({ record: { id: 'saved', abono_days: 10 } });
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana' }] } }} record={{ id: 'plan', employee_id: 'person', start_date: '2026-11-01', end_date: '2026-11-20', abono_days: 10, revision: 2 }} onClose={close} /></QueryClientProvider>);
    expect(screen.getByLabelText('Vender dias de férias?')).toHaveValue('yes');
    expect(screen.getByLabelText('Quantidade de dias para venda')).toHaveValue(10);
    expect(screen.getByLabelText('Quantidade de dias corridos')).toHaveValue(20);
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamento' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(mocks.save.mock.lastCall[0]).toMatchObject({ expectedRevision: 2, payload: { abono_days: 10, end_date: '2026-11-20' } });
  });
  it('lets the scheduler choose a sale or clear it with No without changing rest dates', async () => {
    mocks.save.mockResolvedValueOnce({ record: { id: 'saved', abono_days: 0 } });
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana' }] } }} record={{ id: 'plan', employee_id: 'person', start_date: '2026-11-01', end_date: '2026-11-20', revision: 1 }} onClose={vi.fn()} /></QueryClientProvider>);
    expect(screen.getByLabelText('Vender dias de férias?')).toHaveValue('no');
    fireEvent.change(screen.getByLabelText('Vender dias de férias?'), { target: { value: 'yes' } });
    fireEvent.change(screen.getByLabelText('Quantidade de dias para venda'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Vender dias de férias?'), { target: { value: 'no' } });
    expect(screen.queryByLabelText('Quantidade de dias para venda')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar planejamento' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalled());
    expect(mocks.save.mock.lastCall[0].payload).toMatchObject({ abono_days: 0, end_date: '2026-11-20' });
  });
  it.each(['', '0', '11', '1.5'])('refuses an invalid sale quantity %s before saving', async value => {
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana' }] } }} record={{ id: 'plan', employee_id: 'person', start_date: '2026-11-01', end_date: '2026-11-20', revision: 1 }} onClose={vi.fn()} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Vender dias de férias?'), { target: { value: 'yes' } });
    fireEvent.change(screen.getByLabelText('Quantidade de dias para venda'), { target: { value } });
    fireEvent.submit(screen.getByRole('button', { name: 'Salvar planejamento' }).closest('form'));
    expect(await screen.findByRole('alert')).toHaveTextContent('quantidade de dias para venda');
    expect(mocks.save).not.toHaveBeenCalled();
  });
  it('registers by employee UUID without requiring a contractual or acquisition record and preserves retries', async () => {
    mocks.save.mockRejectedValueOnce(new Error('Rede indisponível')).mockResolvedValueOnce({ record: { id: 'saved' } });
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana', corporate_id: '000123' }] } }} onClose={close} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Colaborador'), { target: { value: 'person' } });
    fireEvent.change(screen.getByLabelText('Primeiro dia de férias'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Quantidade de dias corridos'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Confirmar agendamento/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar agendamento' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rede indisponível');
    expect(screen.getByLabelText('Primeiro dia de férias')).toHaveValue('2026-11-01');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar agendamento' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ payload: { employee_id: 'person', start_date: '2026-11-01', end_date: '2026-11-15', control_confirmed: true }, expectedRevision: null });
    expect(mocks.save.mock.calls[0][0].requestId).toBe(mocks.save.mock.calls[1][0].requestId);
    expect(mocks.save.mock.calls[0][0].payload).not.toHaveProperty('status');
  });
  it('corrects a pending imported schedule without requiring an approval or a balance', async () => {
    mocks.save.mockResolvedValueOnce({ record: { id: 'imported', status: 'approved', revision: 3, control_confirmed: true } });
    const close = vi.fn(), saved = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana' }] } }} record={{ id: 'imported', employee_id: 'person', status: 'approved', revision: 2, source: 'LSM-Ferias · datas efetivas reconciliadas, pendente de conferência', historical_fact: true, start_date: '2026-10-19', end_date: '2026-11-03' }} onClose={close} onSaved={saved} /></QueryClientProvider>);
    expect(screen.getByLabelText('Quantidade de dias corridos')).toHaveValue(16);
    fireEvent.change(screen.getByLabelText('Primeiro dia de férias'), { target: { value: '2026-10-26' } });
    expect(screen.getByText('10/11/2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Salvar correção' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Motivo da correção'), { target: { value: 'Conferência das datas com a colaboradora' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar correção' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(mocks.save.mock.lastCall[0]).toMatchObject({ expectedRevision: 2, payload: { id: 'imported', start_date: '2026-10-26', end_date: '2026-11-10', change_reason: 'Conferência das datas com a colaboradora', control_confirmed: true } });
    expect(mocks.save.mock.lastCall[0].payload).not.toHaveProperty('status');
    expect(saved).toHaveBeenCalled();
  });
});

