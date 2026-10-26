import { describe,it,expect,vi } from 'vitest';
import { render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import ReportRecipientSetup from './ReportRecipientSetup';
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const recipient={id:'external',kind:'contact',name:'Contato externo',report_phone:'+5511666666666',report_delivery_enabled:true};
const data={configured:true,webhookReady:true,tokenVersion:1,destinations:[]};
function setup(extra={}) {
 const user=userEvent.setup(), qc=new QueryClient();
 const action=vi.fn(async(body,after)=>{if(after)await after({url:'https://t.me/existing_bot?start=synthetic',expiresAt:'2099-01-01T00:00:00Z'});});
 const props={recipient,data,action,...extra};
 const wrapper=values=><QueryClientProvider client={qc}><ReportRecipientSetup {...props} {...values}/></QueryClientProvider>;
 const view=render(wrapper());return {user,action,rerender:values=>view.rerender(wrapper(values))};
}
describe('recipient setup within a send or group',()=>{
 it('renders an unconfigured contact without a phone or token version instead of a blank page',()=>{
  setup({recipient:{id:'new',name:'Nova pessoa',report_delivery_enabled:true},data:{configured:false,destinations:[]}});
  expect(screen.getByText('Sem telefone')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Copiar link de ativação',exact:true})).toBeDisabled();
 });
 it('copies one contact invitation, reuses it and requires owner confirmation before a test',async()=>{
  const {user,action,rerender}=setup();
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  expect(action).toHaveBeenCalledExactlyOnceWith({action:'create_link',contactId:'external'},expect.any(Function));
  expect(await navigator.clipboard.readText()).toBe('https://t.me/existing_bot?start=synthetic');
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação novamente'}));
  expect(action).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button',{name:'Enviar teste e liberar'})).toBeNull();
  rerender({data:{...data,destinations:[{id:'confirmed-destination',contact_id:'external',link_verified_at:'confirmed',token_version:1}]}});
  await user.click(screen.getByRole('button',{name:'Enviar teste e liberar'}));
  expect(action).toHaveBeenLastCalledWith({action:'test_recipient',id:'confirmed-destination'},expect.any(Function));
  expect(action.mock.calls.some(([body])=>body.action==='configure_bot' || body.action==='send')).toBe(false);
 });
 it('does not reuse an invitation after the phone or bot version changes',async()=>{
  const {user,action,rerender}=setup();
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  rerender({recipient:{...recipient,report_phone:'+5511777777777'},data:{...data,tokenVersion:2}});
  expect(screen.queryByText(/Link de ativação pronto para/)).toBeNull();
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  await waitFor(()=>expect(action).toHaveBeenCalledTimes(2));
 });
 it('does not display or reuse a link whose expiry has already passed',async()=>{
  const action=vi.fn(async(_body,after)=>after({url:'https://t.me/existing_bot?start=expired',expiresAt:new Date(Date.now()-1000).toISOString()}));
  const {user}=setup({action});
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  expect(screen.queryByText(/Link de ativação pronto para/)).toBeNull();
  expect(screen.queryByLabelText('Convite Telegram de Contato externo')).toBeNull();
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  expect(action).toHaveBeenCalledTimes(2);
 });
 it('allows another explicit test for a ready destination without a new invitation or bot',async()=>{
  const {user,action}=setup({recipient:{...recipient,kind:undefined},data:{...data,destinations:[{id:'ready',profile_id:'external',link_verified_at:'date',verified_at:'date',tested_at:'date',active:true,token_version:1}]}});
  expect(screen.getByText('Telegram pronto')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Copiar link de ativação/})).toBeNull();
  expect(action).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button',{name:'Enviar novo teste'}));
  expect(action).toHaveBeenCalledExactlyOnceWith({action:'test_recipient',id:'ready'},expect.any(Function));
 });
});
