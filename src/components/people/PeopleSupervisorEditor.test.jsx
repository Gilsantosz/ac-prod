import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mocks=vi.hoisted(()=>({ save:vi.fn() }));
vi.mock('@/lib/peopleControlService',()=>({ saveEmployeeSupervisor:mocks.save }));
import PeopleSupervisorEditor from './PeopleSupervisorEditor';
const record={id:'employee-a',name:'Pessoa sintética',supervisor_id:'supervisor-a',supervisor_name:'Supervisor A',supervisor_revision:3};
const mount=()=>{const close=vi.fn();const client=new QueryClient();const invalidate=vi.spyOn(client,'invalidateQueries');render(<QueryClientProvider client={client}><PeopleSupervisorEditor record={record} workspace={{data:{supervisors:[{id:'supervisor-a',name:'Supervisor A',role:'supervisor'},{id:'supervisor-b',name:'Supervisor B',role:'supervisor'}]}}} onClose={close} /></QueryClientProvider>);return{close,invalidate};};
beforeEach(()=>{mocks.save.mockReset().mockResolvedValue({record:{}});});
describe('vínculo de supervisor por setor',()=>{
 it('persists an explicit transfer with its optimistic revision and refreshes dependent lists',async()=>{
  const {close,invalidate}=mount();
  expect(mocks.save).not.toHaveBeenCalled();
  await userEvent.selectOptions(screen.getByLabelText('Gestor responsável'),'supervisor-b');
  await userEvent.click(screen.getByRole('button',{name:'Salvar vínculo'}));
  expect(mocks.save).toHaveBeenCalledWith({employeeId:'employee-a',supervisorId:'supervisor-b',expectedRevision:3,requestId:expect.any(String)});
  await waitFor(()=>expect(close).toHaveBeenCalledOnce());
  expect(invalidate).toHaveBeenCalledWith({queryKey:['people-workspace']},{cancelRefetch:false});
  expect(invalidate).toHaveBeenCalledWith({queryKey:['manual-daily-report']},{cancelRefetch:false});
 });
 it('supports unassignment and preserves the request identity on an uncertain retry',async()=>{
  mocks.save.mockRejectedValueOnce(new Error('Confirme a conexão e tente novamente.'));
  const {close}=mount();
  await userEvent.selectOptions(screen.getByLabelText('Gestor responsável'),'');
  await userEvent.click(screen.getByRole('button',{name:'Salvar vínculo'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Confirme a conexão');
  expect(close).not.toHaveBeenCalled();
  const request=mocks.save.mock.lastCall[0];expect(request.supervisorId).toBeNull();
  await userEvent.click(screen.getByRole('button',{name:'Salvar vínculo'}));
  expect(mocks.save.mock.lastCall[0]).toEqual(request);
  await waitFor(()=>expect(close).toHaveBeenCalledOnce());
 });
});

it('offers only ADM, manager and supervisor profiles, retaining an ineligible old link as disabled', () => {
 const profiles = ['admin','manager','supervisor','operator','viewer','quality_manager'].map(role => ({ id: role, name: role, role }));
 render(<QueryClientProvider client={new QueryClient()}><PeopleSupervisorEditor record={{ id:'person',name:'Pessoa',supervisor_id:'operator',supervisor_name:'Antigo responsável' }} workspace={{data:{supervisors:profiles}}} onClose={vi.fn()} /></QueryClientProvider>);
 expect(screen.getByRole('heading',{name:'Vincular gestor'})).toBeInTheDocument();
 for (const role of ['admin','manager','supervisor']) expect(screen.getByRole('option',{name:new RegExp('^'+role+' ·')})).toBeEnabled();
 for (const role of ['operator','viewer','quality_manager']) expect(screen.queryByRole('option',{name:new RegExp('^'+role+' ·')})).not.toBeInTheDocument();
 expect(screen.getByRole('option',{name:'Antigo responsável'})).toBeDisabled();
 expect(screen.getByRole('button',{name:'Salvar vínculo'})).toBeDisabled();
});
