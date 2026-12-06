import { describe,it,expect,vi } from 'vitest';
import { render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import ReportRecipients from './ReportRecipients';
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const base={configured:true,webhookReady:true,botUsername:'existing_bot',tokenVersion:1,destinations:[],recipients:[
 {id:'a',name:'Márcia',email:'a@example.invalid',report_phone:'',report_delivery_enabled:true},
 {id:'b',name:'João',email:'b@example.invalid',report_phone:'+5511888888888',report_delivery_enabled:true},
]};
function setup(extra={}) {
 const user=userEvent.setup(),client=new QueryClient();
 const action=vi.fn(async(_body,after)=>{if(after)await after({success:true,url:'https://t.me/existing_bot?start=fixture',expiresAt:'2099-01-01T00:00:00Z'});});
 const props={data:base,action,busy:false,...extra};
 const wrapper=value=><QueryClientProvider client={client}><ReportRecipients {...props} {...value}/></QueryClientProvider>;
 const view=render(wrapper());return {user,action,rerenderData:data=>view.rerender(wrapper({data}))};
}
describe('visible activation link with the existing bot',()=>{
 it('saves the Brazilian phone and provides its activation button in the same contact',async()=>{
  const {user,action,rerenderData}=setup();
  expect(screen.getByText(/Não é preciso informar uma nova chave API/)).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'a');
  await user.type(screen.getByLabelText('Telefone internacional'),'(11) 99999-9999');
  expect(screen.getByRole('button',{name:'Copiar link de ativação',exact:true})).toBeDisabled();
  await user.click(screen.getByRole('button',{name:'Salvar contato',exact:true}));
  expect(action).toHaveBeenCalledWith({action:'save_contact',profileId:'a',phone:'+5511999999999',email:'a@example.invalid',enabled:true},expect.any(Function));
  const updated={...base,recipients:[{...base.recipients[0],report_phone:'+5511999999999'},base.recipients[1]]};rerenderData(updated);
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('Link de ativação pronto para Márcia'));
  expect(action).toHaveBeenLastCalledWith({action:'create_link',profileId:'a'},expect.any(Function));
  rerenderData({...updated});
  expect(screen.getByLabelText('Convite Telegram de Márcia')).toHaveValue('https://t.me/existing_bot?start=fixture');
  expect(action.mock.calls.some(([body])=>body.action==='configure_bot' || body.action==='send')).toBe(false);
 });
 it('does not expose or reuse another person activation link after switching contacts',async()=>{
  const {user}=setup();await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'b');
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  expect(await screen.findByLabelText('Convite Telegram de João')).toBeInTheDocument();
  await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'a');
  expect(screen.queryByLabelText('Convite Telegram de João')).toBeNull();
 });
 it('shows delete buttons only where a number is saved, including removed contacts',async()=>{
  const data={...base,contacts:[{id:'c1',name:'Contato Externo',report_phone:'+5511777771260',managed_cells:['Corte']}],removedRecipients:[{id:'c2',name:'Contato Removido',kind:'contact'},{id:'p9',name:'Usuário Removido'}]};
  const {user,action}=setup({data});
  expect(screen.getByRole('button',{name:'Excluir número de Contato Externo'})).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Apagar celular de João'})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/de Márcia$/})).toBeNull();
  await user.click(screen.getByText('Contatos removidos (2)'));
  expect(screen.getByRole('button',{name:'Excluir número de Contato Removido'})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/de Usuário Removido$/})).toBeNull();
  await user.click(screen.getByRole('button',{name:'Excluir número de Contato Externo'}));
  await user.click(screen.getByRole('button',{name:'Excluir definitivamente'}));
  expect(action).toHaveBeenCalledWith({action:'purge_contact',contactId:'c1',confirmed:true},expect.any(Function));
 });
 it('keeps invitations disabled for paused receiving and blocks saving a malformed phone',async()=>{
  const {user,action}=setup({data:{...base,recipients:[{...base.recipients[1],report_delivery_enabled:false}]}});
  await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'b');
  expect(screen.getByRole('button',{name:'Copiar link de ativação',exact:true})).toBeDisabled();
  await user.clear(screen.getByLabelText('Telefone internacional'));await user.type(screen.getByLabelText('Telefone internacional'),'123');
  expect(screen.getByRole('button',{name:'Salvar contato',exact:true})).toBeDisabled();expect(action).not.toHaveBeenCalled();
 });
});
