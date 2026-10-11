import { describe,it,expect,vi,beforeEach } from 'vitest';
import { render,screen,waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import ReportRecipients from './ReportRecipients';

const request=vi.hoisted(()=>vi.fn());
vi.mock('@/lib/telegramReports',()=>({telegramReportAction:request}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const base={configured:true,webhookReady:true,botUsername:'existing_bot',tokenVersion:1,destinations:[],recipients:[
  {id:'a',name:'Márcia',email:'a@example.invalid',report_phone:'',report_delivery_enabled:true},
  {id:'b',name:'João',email:'b@example.invalid',report_phone:'',report_delivery_enabled:true},
]};
function setup(extra={}) {
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  const action=vi.fn(async(_body,after)=>{if(after)await after({success:true});});
  const props={data:base,action,busy:false,...extra};
  const wrapper=value=><QueryClientProvider client={client}><ReportRecipients {...props} {...value}/></QueryClientProvider>;
  const view=render(wrapper());
  return {user:userEvent.setup(),action,rerenderData:data=>view.rerender(wrapper({data}))};
}
describe('phone onboarding with the existing bot',()=>{
  beforeEach(()=>{request.mockReset();request.mockResolvedValue({success:true,url:'https://t.me/existing_bot?start=fixture',expiresAt:'future'});});
  it('saves the Brazilian phone before linking, reuses the bot and preserves the link after server refresh',async()=>{
    const {user,action,rerenderData}=setup();
    expect(screen.getByText(/Não é preciso informar uma nova chave API/)).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'a');
    await user.type(screen.getByLabelText('Telefone internacional'),'(11) 99999-9999');
    await user.click(screen.getByRole('button',{name:'Salvar e vincular Telegram'}));
    await waitFor(()=>expect(screen.getByLabelText('Link de vínculo Telegram')).toHaveValue('https://t.me/existing_bot?start=fixture'));
    expect(action).toHaveBeenCalledWith({action:'save_contact',profileId:'a',phone:'+5511999999999',email:'a@example.invalid',enabled:true},expect.any(Function));
    expect(request).toHaveBeenCalledExactlyOnceWith({action:'create_link',profileId:'a'});
    rerenderData({...base,recipients:[{...base.recipients[0],report_phone:'+5511999999999'},base.recipients[1]]});
    await waitFor(()=>expect(screen.getByLabelText('Telefone internacional')).toHaveValue('+5511999999999'));
    expect(screen.getByLabelText('Link de vínculo Telegram')).toHaveValue('https://t.me/existing_bot?start=fixture');
    expect(request.mock.calls.some(([body])=>body.action==='configure_bot' || body.action==='send')).toBe(false);
  });
  it('clears a private link when another recipient is selected',async()=>{
    const {user}=setup();
    await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'a');
    await user.type(screen.getByLabelText('Telefone internacional'),'11999999999');
    await user.click(screen.getByRole('button',{name:'Salvar e vincular Telegram'}));
    expect(await screen.findByLabelText('Link de vínculo Telegram')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'b');
    expect(screen.queryByLabelText('Link de vínculo Telegram')).not.toBeInTheDocument();
  });
  it('blocks linking until receiving is enabled and the phone is valid',async()=>{
    const {user}=setup({data:{...base,recipients:[{...base.recipients[0],report_delivery_enabled:false}]}});
    await user.selectOptions(screen.getByLabelText('Destinatário para contato'),'a');
    await user.type(screen.getByLabelText('Telefone internacional'),'11999999999');
    expect(screen.getByRole('button',{name:'Salvar e vincular Telegram'})).toBeDisabled();
    await user.click(screen.getByRole('checkbox',{name:'Receber relatórios'}));
    expect(screen.getByRole('button',{name:'Salvar e vincular Telegram'})).toBeEnabled();
    await user.clear(screen.getByLabelText('Telefone internacional'));await user.type(screen.getByLabelText('Telefone internacional'),'123');
    expect(screen.getByRole('button',{name:'Salvar e vincular Telegram'})).toBeDisabled();
    expect(request).not.toHaveBeenCalled();
  });
});
