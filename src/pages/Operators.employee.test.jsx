import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OperatorFormModal } from './Operators';
vi.mock('@/lib/supabaseClient', () => ({supabase:{}}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({user:{id:'synthetic',permission_version:1}}) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({id:'lsm',accountId:'synthetic',generation:1}) }));
vi.mock('@/lib/operatorAdminService', () => ({ fetchOperatorEmployeeRecords: async () => ({ available:true,candidates:[
  {id:'person',name:'Pessoa Sintética',corporate_id:'HR-0123',revision:7,active:true,cell_id:'cut',source_shift:'Turno 2',job_title:'Operador(a)'}]}) }));
describe('HR selection in the real operator form', () => {
  it('fills known identity and sends explicit HR linkage with a separately entered PIN', async () => {
    const submit=vi.fn(),client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    render(<QueryClientProvider client={client}><OperatorFormModal activeCells={[{id:'cut',name:'Corte'}]} allMachines={[]} onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    await waitFor(()=>expect(screen.getByRole('combobox',{name:'Colaborador cadastrado'})).toBeEnabled());
    await userEvent.selectOptions(screen.getByRole('combobox',{name:'Colaborador cadastrado'}),'person');
    expect(screen.getByLabelText('Nome Completo')).toHaveValue('Pessoa Sintética');
    expect(screen.getByTestId('operator-corporate-id')).toHaveTextContent('HR-0123');
    expect(screen.getByLabelText(/PIN de acesso/)).toHaveValue('');
    expect(screen.getByLabelText('Turno Padrão')).toHaveValue('2º Turno');
    await userEvent.type(screen.getByLabelText(/PIN de acesso/),'987654');
    await userEvent.click(screen.getByRole('button',{name:/Salvar|Cadastrar/i}));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({employee_id:'person',employee_revision:7,registration:'987654',cell_ids:['cut']}));
    expect(submit.mock.calls[0][0].employee_request_id).toMatch(/^[a-f0-9-]{36}$/);
    client.clear();
  });
});
