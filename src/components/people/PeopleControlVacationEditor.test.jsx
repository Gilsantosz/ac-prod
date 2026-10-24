import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { describe, it, expect, vi } from 'vitest';
import PeopleControlVacationEditor from './PeopleControlVacationEditor';
const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/lib/peopleControlService', () => ({ savePeopleControlVacation: mocks.save }));
describe('vacation registration for operational control', () => {
  it('registers by employee UUID without requiring a contractual or acquisition record and preserves retries', async () => {
    mocks.save.mockRejectedValueOnce(new Error('Rede indisponível')).mockResolvedValueOnce({ record: { id: 'saved' } });
    const close = vi.fn();
    render(<QueryClientProvider client={new QueryClient()}><PeopleControlVacationEditor workspace={{ data: { employees: [{ id: 'person', name: 'Ana', corporate_id: '000123' }] } }} onClose={close} /></QueryClientProvider>);
    fireEvent.change(screen.getByLabelText('Colaborador'), { target: { value: 'person' } });
    fireEvent.change(screen.getByLabelText('Primeiro dia de férias'), { target: { value: '2026-11-01' } });
    fireEvent.change(screen.getByLabelText('Último dia de férias'), { target: { value: '2026-11-15' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /Período confirmado/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Salvar férias' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Rede indisponível');
    expect(screen.getByLabelText('Primeiro dia de férias')).toHaveValue('2026-11-01');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar férias' }));
    await waitFor(() => expect(close).toHaveBeenCalled());
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ payload: { employee_id: 'person', start_date: '2026-11-01', end_date: '2026-11-15', control_confirmed: true }, expectedRevision: null });
    expect(mocks.save.mock.calls[0][0].requestId).toBe(mocks.save.mock.calls[1][0].requestId);
    expect(mocks.save.mock.calls[0][0].payload).not.toHaveProperty('status');
  });
});
