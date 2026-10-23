import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks = vi.hoisted(() => ({ candidates: [], warning: vi.fn() }));
vi.mock('@/lib/supabaseClient', () => ({ supabase: {} }));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({ user: { id: 'actor', permission_version: '1' } }) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({ id: 'lsm', accountId: 'actor', generation: 1, cells: [] }) }));
vi.mock('@/lib/operatorAdminService', () => ({ fetchOperatorEmployeeRecords: async () => ({ sector_id: 'lsm', available: true, employers: [{ id: 'employer', name: 'Leo' }], candidates: mocks.candidates }) }));
vi.mock('@/hooks/useCells', () => ({ useCells: () => ({}) }));
vi.mock('@/hooks/usePageAccess', () => ({ usePageAccess: () => ({}) }));
vi.mock('@/lib/traceabilityService', () => ({ fetchProductionMachines: vi.fn() }));
vi.mock('@/components/people/PeopleCoverageSummary', () => ({ default: () => null }));
vi.mock('@/components/daily/DailyTableElements', () => ({ CellIcon: () => null, ShiftLabel: () => null }));
vi.mock('@/components/ui/dropdown-menu', () => ({ DropdownMenu: () => null, DropdownMenuTrigger: () => null, DropdownMenuContent: () => null, DropdownMenuItem: () => null, DropdownMenuSeparator: () => null }));
vi.mock('sonner', () => ({ toast: { warning: mocks.warning } }));
import { OperatorFormModal } from './Operators';
const cells = [{ id: 'emb', name: 'Embalagem' }, { id: 'corte', name: 'Corte' }];
function form(operator = null) {
  const onSubmit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><OperatorFormModal operator={operator} activeCells={cells} allMachines={[]} onClose={vi.fn()} onSubmit={onSubmit} loading={false} /></QueryClientProvider>);
  return onSubmit;
}
beforeEach(() => { mocks.candidates = []; });
describe('operator personnel editing', () => {
  it('creates an operator with an independent personnel number and a stable retry request', async () => {
    const submit = form();
    fireEvent.change(await screen.findByLabelText('Matrícula do colaborador'), { target: { value: '000123' } });
    fireEvent.change(screen.getByLabelText('Nome Completo'), { target: { value: 'Ana Nova' } });
    fireEvent.change(screen.getByLabelText('Login Único'), { target: { value: 'ana.nova' } });
    fireEvent.change(screen.getByLabelText('Célula Principal'), { target: { value: 'emb' } });
    fireEvent.change(screen.getByLabelText('PIN de acesso'), { target: { value: '7294' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    await waitFor(() => expect(submit).toHaveBeenCalledTimes(1));
    expect(submit.mock.calls[0][0]).toMatchObject({ employee_id: null, employer_id: 'employer', corporate_id: '000123', registration: '7294', primary_cell_id: 'emb' });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(submit.mock.calls[1][0].employee_request_id).toBe(submit.mock.calls[0][0].employee_request_id);
  });
  it('permits editing the linked number, name, function, contacts, cell, shift and hours while preserving a blank PIN', async () => {
    mocks.candidates = [{ id: 'person', operator_id: 'op', revision: 4, employer_id: 'employer', corporate_id: '101010', name: 'Dalinda', job_title: 'Operadora', cell_id: 'emb', cell_name: 'Embalagem', shift: '2º Turno' }];
    const submit = form({ id: 'op', name: 'Dalinda', login_name: 'pessoa.101010', active: true, primary_cell_id: 'emb', shift: '2º Turno', cell_assignments: [{ cell_id: 'emb', active: true }] });
    await waitFor(() => expect(screen.getByLabelText('Matrícula do colaborador')).toHaveValue('101010'));
    fireEvent.change(screen.getByLabelText('Matrícula do colaborador'), { target: { value: '001234' } });
    fireEvent.change(screen.getByLabelText('Nome Completo'), { target: { value: 'Dalinda Atualizada' } });
    fireEvent.change(screen.getByLabelText('Função'), { target: { value: 'Operadora II' } });
    fireEvent.change(screen.getByLabelText('Telefone'), { target: { value: '11999990000' } });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'dalinda@example.test' } });
    fireEvent.change(screen.getByLabelText('Célula Principal'), { target: { value: 'corte' } });
    fireEvent.change(screen.getByLabelText('Turno Padrão'), { target: { value: '1º Turno' } });
    fireEvent.change(screen.getByLabelText('Horário Início'), { target: { value: '06:30' } });
    fireEvent.change(screen.getByLabelText('Horário Fim'), { target: { value: '14:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(submit.mock.calls[0][0]).toMatchObject({ employee_id: 'person', employee_revision: 4, corporate_id: '001234', name: 'Dalinda Atualizada', job_title: 'Operadora II', contact_phone: '11999990000', contact_email: 'dalinda@example.test', primary_cell_id: 'corte', shift: '1º Turno', shift_start_time: '06:30:00', shift_end_time: '14:30:00', registration: '' });
  });
  it('registers administrative personnel with an area and without productive access', async () => {
    const submit = form();
    fireEvent.change(await screen.findByLabelText('Matrícula do colaborador'), { target: { value: '000999' } });
    fireEvent.change(screen.getByLabelText('Nome Completo'), { target: { value: 'Bruno ADM' } });
    fireEvent.change(screen.getByLabelText('Login Único'), { target: { value: 'bruno.adm' } });
    fireEvent.change(screen.getByLabelText('Área do colaborador'), { target: { value: 'ADM' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar Alterações' }));
    expect(submit.mock.calls[0][0]).toMatchObject({ corporate_id: '000999', area_name: 'ADM', cell_ids: [], primary_cell_id: null, registration: '' });
  });
});
