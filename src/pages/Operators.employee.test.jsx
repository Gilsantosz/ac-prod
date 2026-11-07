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
describe('operator form without the HR picker', () => {
  it('preserves an authorized machine when editing with no primary machine and no password change', async () => {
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
    await waitFor(()=>expect(screen.getByRole('button',{name:'Salvar Alterações'})).toBeEnabled());
    await userEvent.click(screen.getByRole('button',{name:'Salvar Alterações'}));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({
      primary_machine_id:null,machine_ids:['machine'],cell_ids:['pack'],
      registration:'',corporate_id:'000456',employer_id:'fixture-employer',shift_start_time:'14:00:00',shift_end_time:'22:00:00',
      replacement_enabled:true,login_name:'synthetic.packaging',
    }));
    client.clear();
  });
  it('generates the login from the machine (station) and avoids logins already in use', async () => {
    const submit=vi.fn(),client=new QueryClient({defaultOptions:{queries:{retry:false}}});
    render(<QueryClientProvider client={client}><OperatorFormModal takenLogins={['jprojepack']} activeCells={[{id:'pack',name:'Embalagem'}]}
      allMachines={[{id:'machine',name:'Projepack',cell_id:'pack',cell_name:'Embalagem',active:true}]} onClose={vi.fn()} onSubmit={submit} /></QueryClientProvider>);
    await userEvent.type(screen.getByLabelText('Nome Completo'),'José Lima');
    await userEvent.type(screen.getByTestId('operator-corporate-id'),'4321');
    await userEvent.selectOptions(screen.getByLabelText('Célula Principal'),'pack');
    await userEvent.selectOptions(screen.getByLabelText('Máquina Principal'),'machine');
    expect(screen.getByLabelText('Login (gerado)')).toHaveValue('jprojepack2');
    await waitFor(()=>expect(screen.getByRole('button',{name:'Salvar Alterações'})).toBeEnabled());
    await userEvent.click(screen.getByRole('button',{name:'Salvar Alterações'}));
    expect(submit).toHaveBeenCalledWith(expect.objectContaining({login_name:'jprojepack2',registration:'4321',corporate_id:'4321',primary_machine_id:'machine'}));
    client.clear();
  });
});
