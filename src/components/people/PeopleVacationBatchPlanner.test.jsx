import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import PeopleVacationBatchPlanner from './PeopleVacationBatchPlanner';
const mocks=vi.hoisted(()=>({fetch:vi.fn(),production:{state:'unavailable'}}));
vi.mock('@/hooks/usePeopleDashboardSources',()=>({usePeopleDashboardSources:()=>({production:mocks.production})}));
vi.mock('@/lib/peopleVacationBatchWorkspace',()=>({fetchBatchVacationWorkspace:mocks.fetch}));
vi.mock('./peoplePresentation',()=>({civilToday:()=> '2026-01-01',civilDate:value=>value||'Pendente',fmtNumber:value=>String(value)}));
const fixture=()=>({
 sector_id:'test',permissions:{manage_hr_records:true},employees:[{id:'a',name:'Ana'},{id:'b',name:'Bia'}],
 employments:['a','b'].map(id=>({id:'e'+id,employee_id:id,status:'active',admission_date:'2024-01-01'})),
 vacation_periods:['a','b'].map(id=>({id:'p'+id,employment_id:'e'+id,acquisition_start:'2025-01-01',acquisition_end:'2025-12-31',concession_end:'2026-12-31',entitlement_days:30,available_days:30})),
 schedules:[],vacations:[],absences:[],allocations:[],calendars:[],
});
let command, close, saved;
const mount=()=>render(<PeopleVacationBatchPlanner workspace={{data:fixture(),command}} filters={{from:'2026-02-01',to:'2026-04-30'}} onClose={close} onSaved={saved} onSingle={vi.fn()} />);
const generate=async()=>{
 fireEvent.click(screen.getByRole('checkbox',{name:'Ana'}));fireEvent.click(screen.getByRole('checkbox',{name:'Bia'}));
 fireEvent.click(screen.getByRole('button',{name:'Sugerir datas para os selecionados'}));
 await screen.findByRole('region',{name:'Propostas por colaborador'});
};
const person=name=>within(screen.getByRole('group',{name,exact:true}));
beforeEach(()=>{mocks.fetch.mockReset().mockResolvedValue(fixture());command=vi.fn().mockImplementation(async({payload})=>({record:{...payload,id:'saved-'+payload.employment_id,revision:1}}));close=vi.fn();saved=vi.fn();});
describe('group vacation workflow',()=>{
 it('suggests two people without writing and explicitly confirms a 20/10 sale',async()=>{
  mount();await generate();expect(command).not.toHaveBeenCalled();
  fireEvent.change(person('Ana').getByLabelText('Dias de descanso'),{target:{value:'20'}});
  expect(person('Ana').getByText('O colaborador quer vender os 10 dias restantes de férias?')).toBeVisible();
  expect(screen.getByRole('button',{name:'Salvar planejamentos'})).toBeDisabled();
  fireEvent.click(person('Ana').getByLabelText('Sim, quer vender'));
  fireEvent.change(person('Bia').getByLabelText('Dias de descanso'),{target:{value:'0'}});
  fireEvent.click(screen.getByRole('button',{name:'Salvar planejamentos'}));
  await waitFor(()=>expect(close).toHaveBeenCalledOnce());
  expect(command).toHaveBeenCalledOnce();expect(command.mock.calls[0][0].payload).toMatchObject({employment_id:'ea',period_id:'pa',abono_days:10,status:'draft'});
  expect(saved.mock.calls[0][0]).toHaveLength(1);
 });
 it('locks edits outside the permitted window, invalidates impact and clears a sale when days change',async()=>{
  mount();await generate();
  fireEvent.change(person('Ana').getByLabelText('Dias de descanso'),{target:{value:'20'}});
  fireEvent.click(person('Ana').getByLabelText('Sim, quer vender'));
  fireEvent.change(person('Ana').getByLabelText('Dias de descanso'),{target:{value:'25'}});
  expect(person('Ana').getByLabelText('Sim, quer vender')).not.toBeChecked();
  fireEvent.click(person('Ana').getByLabelText('Não, manter saldo'));
  fireEvent.change(person('Ana').getByLabelText('Início sugerido'),{target:{value:'2026-04-20'}});
  expect(person('Ana').getByText('Todo o descanso deve ficar dentro do período permitido.')).toBeVisible();
  expect(screen.getByRole('button',{name:'Salvar planejamentos'})).toBeDisabled();
  expect(screen.queryByRole('region',{name:'Impacto conjunto'})).not.toBeInTheDocument();
 });
 it('retains a partially saved batch and retries only the unconfirmed person',async()=>{
  command.mockResolvedValueOnce({record:{id:'saved-a',status:'draft'}}).mockRejectedValueOnce(new Error('Conexão interrompida')).mockResolvedValueOnce({record:{id:'saved-b',status:'draft'}});
  mount();await generate();fireEvent.click(screen.getByRole('button',{name:'Salvar planejamentos'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Conexão interrompida');
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByRole('group',{name:'Ana · Salvo'})).toBeDisabled();
  fireEvent.click(screen.getByRole('button',{name:'Continuar salvamento'}));
  await waitFor(()=>expect(close).toHaveBeenCalledOnce());
  expect(command).toHaveBeenCalledTimes(3);
  expect(command.mock.calls[2][0]).toEqual(command.mock.calls[1][0]);
  expect(saved.mock.calls[0][0]).toHaveLength(2);
 });
 it('revalidates a changed balance before any write',async()=>{
  mount();await generate();
  const changed=fixture();changed.vacation_periods[0].available_days=5;mocks.fetch.mockResolvedValue(changed);
  fireEvent.click(screen.getByRole('button',{name:'Salvar planejamentos'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('saldo disponível');
  expect(command).not.toHaveBeenCalled();
 });
});

it('does not silently change the number of days the employee agreed to sell after a balance refresh',async()=>{
 mount();await generate();
 fireEvent.change(person('Ana').getByLabelText('Dias de descanso'),{target:{value:'20'}});
 fireEvent.click(person('Ana').getByLabelText('Sim, quer vender'));
 fireEvent.change(person('Bia').getByLabelText('Dias de descanso'),{target:{value:'0'}});
 const changed=fixture();changed.vacation_periods[0].available_days=25;mocks.fetch.mockResolvedValue(changed);
 fireEvent.click(screen.getByRole('button',{name:'Salvar planejamentos'}));
 expect(await screen.findByRole('alert')).toHaveTextContent('O saldo ou o abono mudou');
 expect(command).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'Atualizar impacto conjunto'}));
 await waitFor(()=>expect(person('Ana').getByLabelText('Sim, quer vender')).not.toBeChecked());
 expect(person('Ana').getByText('O colaborador quer vender os 5 dias restantes de férias?')).toBeVisible();
});
