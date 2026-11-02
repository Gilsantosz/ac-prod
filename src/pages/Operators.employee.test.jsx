import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { OperatorFormModal } from './Operators';
vi.mock('@/lib/supabaseClient', () => ({supabase:{}}));
vi.mock('@/lib/AuthContext', () => ({ useAuth: () => ({user:{id:'synthetic',permission_version:1}}) }));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', () => ({ getWorkspaceContext: () => ({id:'lsm',accountId:'synthetic',generation:1}) }));
vi.mock('@/lib/operatorAdminService', () => ({ fetchOperatorEmployeeRecords: async () => ({ available:true,employers:[{id:'fixture-employer',name:'Empresa sintética'}],candidates:[
  {id:'person',name:'Pessoa Sintética',corporate_id:'000123',employer_id:'fixture-employer',revision:7,active:true,cell_id:'cut',source_shift:'Turno 2',job_title:'Operador(a)'}]}) }));
describe('HR selection in the real operator form', () => {
  it('preserves an authorized machine when editing with no primary machine and no PIN change', async () => {
    const submit=vi.fn(),client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    render(<QueryClientProvider client={client}><OperatorFormModal
      operator={{id:'operator',name:'Pessoa Sintética',login_name:'synthetic.packaging',corporate_id:'000456',
        active:true,shift:'2º Turno',shift_start_time:'14:00:00',shift_end_time:'22:00:00',
        replacement_enabled:true,primary_cell_id:'pack',primary_machine_id:null,
        cell_assignments:[{cell_id:'pack',active:true}],
        machine_assignments:[{machine_id:'machine',active:true}]}}
      activeCells={[{id:'pack',name:'Embalagem'}]}
      allMachines={[{id:'machine',name:'Projepack',cell_id:'pack',cell_name:'Embalagem',active:true}]}
      onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    expect(screen.getByLabelText('Máquina Principal')).toHaveValue('');
    expect(screen.getByRole('checkbox',{name:'Projepack'})).toBeChecked();
    expect(screen.getByLabelText(/PIN de acesso/)).toHaveValue('');
    await waitFor(()=>expect(screen.getByLabelText('Empresa')).toHaveValue('fixture-employer'));
    await userEvent.click(screen.getByRole('button',{name:'Salvar Alterações'}));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      primary_machine_id:null,machine_ids:['machine'],cell_ids:['pack'],
      registration:'',corporate_id:'000456',employer_id:'fixture-employer',shift_start_time:'14:00:00',shift_end_time:'22:00:00',
      replacement_enabled:true,
    }));
    client.clear();
  });
  it('fills known identity and sends explicit HR linkage with a separately entered PIN', async () => {
    const submit=vi.fn(),client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    render(<QueryClientProvider client={client}><OperatorFormModal activeCells={[{id:'cut',name:'Corte'}]} allMachines={[]} onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    await waitFor(()=>expect(screen.getByRole('combobox',{name:'Colaborador cadastrado'})).toBeEnabled());
    await userEvent.selectOptions(screen.getByRole('combobox',{name:'Colaborador cadastrado'}),'person');
    expect(screen.getByLabelText('Nome Completo')).toHaveValue('Pessoa Sintética');
    expect(screen.getByTestId('operator-corporate-id')).toHaveValue('000123');
    expect(screen.getByLabelText(/PIN de acesso/)).toHaveValue('');
    expect(screen.getByLabelText('Turno Padrão')).toHaveValue('2º Turno');
    await userEvent.type(screen.getByLabelText(/PIN de acesso/),'987654');
    await userEvent.click(screen.getByRole('button', { name: 'Mostrar PIN' }));
    expect(screen.getByLabelText(/PIN de acesso/)).toHaveAttribute('type', 'text');
    expect(submit).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Ocultar PIN' }));
    expect(screen.getByLabelText(/PIN de acesso/)).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button',{name:/Salvar|Cadastrar/i}));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({employee_id:'person',employee_revision:7,corporate_id:'000123',employer_id:'fixture-employer',registration:'987654',cell_ids:['cut']}));
    expect(submit.mock.calls[0][0].employee_request_id).toMatch(/^[a-f0-9-]{36}$/);
    client.clear();
  });
});
