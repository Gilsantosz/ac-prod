import { describe,it,expect,vi } from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReportNumberDelete from './ReportNumberDelete';
vi.mock('sonner',()=>({toast:{success:vi.fn()}}));

describe('excluir número salvo',()=>{
 it('pede confirmação e Cancelar não grava nada',async()=>{
  const user=userEvent.setup(),action=vi.fn();
  render(<ReportNumberDelete recipient={{id:'c1',name:'Contato Sintético',kind:'contact',report_phone:'+5511999991234'}} action={action}/>);
  await user.click(screen.getByRole('button',{name:'Excluir número de Contato Sintético'}));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('final 1234');
  expect(screen.getByRole('alertdialog')).toHaveTextContent('Não dá para desfazer');
  await user.click(screen.getByRole('button',{name:'Cancelar'}));
  expect(action).not.toHaveBeenCalled();
 });
 it('contato externo é apagado de vez depois da confirmação',async()=>{
  const user=userEvent.setup(),onDeleted=vi.fn(),action=vi.fn(async(_body,after)=>after({success:true,purged:true,schedulesPaused:0,whatsappSchedulesRemoved:1}));
  render(<ReportNumberDelete recipient={{id:'c1',name:'Contato Sintético',kind:'contact',report_phone:'+5511999991234'}} action={action} onDeleted={onDeleted}/>);
  await user.click(screen.getByRole('button',{name:'Excluir número de Contato Sintético'}));
  await user.click(screen.getByRole('button',{name:'Excluir definitivamente'}));
  expect(action).toHaveBeenCalledWith({action:'purge_contact',contactId:'c1',confirmed:true},expect.any(Function));
  await waitFor(()=>expect(onDeleted).toHaveBeenCalledOnce());
 });
 it('usuário do LeoFlow perde só o celular; e-mail e recebimento ficam como estão',async()=>{
  const user=userEvent.setup(),action=vi.fn(async(_body,after)=>after({success:true}));
  render(<ReportNumberDelete recipient={{id:'p1',name:'Pessoa Sintética',report_phone:'+5511999995678',report_email:'pessoa@exemplo.test',report_delivery_enabled:true}} action={action}/>);
  await user.click(screen.getByRole('button',{name:'Apagar celular de Pessoa Sintética'}));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('A conta e o e-mail continuam');
  await user.click(screen.getByRole('button',{name:'Apagar celular'}));
  expect(action).toHaveBeenCalledWith({action:'save_contact',profileId:'p1',phone:'',email:'pessoa@exemplo.test',enabled:true},expect.any(Function));
 });
});
