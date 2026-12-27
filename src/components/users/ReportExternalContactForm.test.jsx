import {describe,it,expect,vi,beforeEach} from 'vitest';
import {render,screen,waitFor} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReportExternalContactForm from './ReportExternalContactForm';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
function wrapped(props){return <QueryClientProvider client={new QueryClient()}><ReportExternalContactForm {...props}/></QueryClientProvider>;}
const request=vi.hoisted(()=>vi.fn());
const actor=vi.hoisted(()=>({current:{role:'admin'}}));
vi.mock('@/hooks/useCells',()=>({useCells:()=>({activeCells:[{id:'cell-a',name:'Corte LSM'},{id:'cell-b',name:'Bordo LSM'}]})}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:actor.current})}));
const other=vi.hoisted(()=>({sectors:[],calls:[]}));
vi.mock('@/lib/telegramReports',()=>({telegramReportAction:request,telegramReportActionForSector:async(id,body)=>{other.calls.push([id,body]);return {success:true};}}));
vi.mock('@/hooks/useSectors',()=>({useSectors:()=>({sectors:other.sectors})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',async importOriginal=>({...await importOriginal(),getWorkspaceContext:()=>({id:'sector-current'})}));
vi.mock('sonner',()=>({toast:{success:vi.fn(),error:vi.fn()}}));
const contact={id:'external',kind:'contact',name:'Pessoa externa',report_phone:'+5511666666666',report_email:null,managed_cells:['Corte LSM'],report_delivery_enabled:true};
const base={configured:true,webhookReady:true,tokenVersion:1,contacts:[],destinations:[]};
describe('external contact registration',()=>{
 it('registers the same phone in other selected sectors with their own cells',async()=>{
  other.sectors=[{id:'sector-current',name:'Marcenaria',active:true,cells:[{name:'Corte LSM'}]},{id:'sector-cut',name:'Corte',active:true,cells:[{name:'Seccionadora'},{name:'Nesting'}]},{id:'sector-off',name:'Antigo',active:false,cells:[]}];
  const user=userEvent.setup(), action=vi.fn(async(_body,after)=>{if(after)await after({success:true,contact});});
  render(wrapped({data:base,action,onCancel:vi.fn(),busy:false,closeAfterSave:true}));
  await user.type(screen.getByLabelText('Nome do contato'),'Pessoa externa');
  await user.type(screen.getByLabelText('Celular com DDD'),'(11) 96666-6666');
  await user.click(screen.getByRole('checkbox',{name:'Permitir Corte LSM para o contato'}));
  expect(screen.queryByRole('checkbox',{name:'Cadastrar também no setor Antigo'})).toBeNull();
  await user.click(screen.getByRole('checkbox',{name:'Cadastrar também no setor Corte'}));
  await user.click(screen.getByRole('button',{name:'Salvar contato por celular'}));
  expect(await screen.findByRole('alert')).toHaveTextContent('Escolha ao menos uma célula em cada setor marcado');
  await user.click(screen.getByRole('checkbox',{name:'Permitir Nesting no setor Corte'}));
  await user.click(screen.getByRole('button',{name:'Salvar contato por celular'}));
  await waitFor(()=>expect(other.calls).toEqual([['sector-cut',{action:'save_external_contact',name:'Pessoa externa',phone:'+5511966666666',email:'',cells:['Nesting'],enabled:true}]]));
 });
 beforeEach(()=>{other.sectors=[];other.calls=[];actor.current={role:'admin'};request.mockReset();request.mockResolvedValue({success:true,url:'https://t.me/existing_bot?start=fixture'});});
 it('requires explicit cells and saves a phone without a system account, then links its own contact ID',async()=>{
  const user=userEvent.setup(), action=vi.fn(async(_body,after)=>{if(after)await after({success:true,contact,url:'https://t.me/existing_bot?start=fixture'});});
  const view=render(wrapped({data:base,action,onCancel:vi.fn(),busy:false}));
  await user.type(screen.getByLabelText('Nome do contato'),'Pessoa externa');
  await user.type(screen.getByLabelText('Celular com DDD'),'11666666666');
  expect(screen.getByRole('button',{name:'Salvar contato por celular'})).toBeDisabled();
  await user.click(screen.getByRole('checkbox',{name:'Permitir Corte LSM para o contato'}));
  await user.click(screen.getByRole('button',{name:'Salvar contato por celular'}));
  view.rerender(wrapped({data:{...base,contacts:[contact]},contact,action,onCancel:vi.fn(),busy:false}));
  await user.click(screen.getByRole('button',{name:'Copiar link de ativação',exact:true}));
  await waitFor(()=>expect(screen.getByLabelText('Convite Telegram de Pessoa externa')).toHaveValue('https://t.me/existing_bot?start=fixture'));
  expect(action).toHaveBeenCalledWith({action:'save_external_contact',contactId:undefined,name:'Pessoa externa',phone:'+5511666666666',email:'',cells:['Corte LSM'],enabled:true},expect.any(Function));
  expect(action).toHaveBeenLastCalledWith({action:'create_link',contactId:'external'},expect.any(Function));
  view.rerender(wrapped({data:{...base,contacts:[contact]},contact,action,onCancel:vi.fn(),busy:false}));
  expect(screen.getByLabelText('Convite Telegram de Pessoa externa')).toHaveValue('https://t.me/existing_bot?start=fixture');
  await user.type(screen.getByLabelText('Celular com DDD'),'0');
  expect(screen.getByRole('button',{name:'Copiar link de ativação novamente'})).toBeDisabled();
  expect(screen.queryByRole('button',{name:'Enviar teste e liberar'})).toBeNull();
 });
 it('shows only the creator cell when the legacy managed list is empty',()=>{
  actor.current={role:'operator',cell:'Corte LSM'};
  render(<ReportExternalContactForm data={base} action={vi.fn()} onCancel={vi.fn()} busy={false}/>);
  expect(screen.getByRole('checkbox',{name:'Permitir Corte LSM para o contato'})).toBeInTheDocument();
  expect(screen.queryByRole('checkbox',{name:'Permitir Bordo LSM para o contato'})).toBeNull();
 });
 it('selects the saved external contact inline and never creates a bot or sends a report',async()=>{
  const user=userEvent.setup(), saved=vi.fn(),action=vi.fn(async(_body,after)=>after({success:true,contact}));
  render(<ReportExternalContactForm data={base} contact={contact} action={action} onSaved={saved} onCancel={vi.fn()} closeAfterSave busy={false}/>);
  await user.click(screen.getByRole('button',{name:'Salvar contato por celular'}));
  await waitFor(()=>expect(saved).toHaveBeenCalledWith(contact));expect(request).not.toHaveBeenCalled();
 });
});
