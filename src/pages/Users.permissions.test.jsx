import { act,fireEvent,render,screen } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Users from './Users';
const state=vi.hoisted(()=>({user:null,me:vi.fn(),listProps:null}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/lib/localDb',()=>({base44:{auth:{me:state.me},entities:{User:{list:async()=>[]},Cell:{list:async()=>[]},EmailRecipientGroup:{list:async()=>[]},ReportDeliveryHistory:{list:async()=>[]},ReportSchedule:{list:async()=>[]}}}}));
vi.mock('@/hooks/useReportContacts',()=>({useReportContacts:()=>({})}));
vi.mock('@/components/sectors/AccountSectorAccessPanel',()=>({default:()=> <p>Painel administrativo de setores</p>}));
vi.mock('@/components/users/CreateUserModal',()=>({default:()=>null}));
vi.mock('@/components/users/UserList',()=>({default:props=>{state.listProps=props;return <p>Lista {props.readOnly?'somente consulta':'edição'} · {props.currentUser?.id}</p>;}}));
vi.mock('@/components/users/ReportRecipients',()=>({ReportRecipientsPanel:()=>null}));
vi.mock('@/components/users/TelegramReportControls',()=>({default:()=>null}));
vi.mock('@/components/users/ReportGroupsPanel',()=>({default:()=>null}));
vi.mock('@/components/users/ReportSchedulesManager',()=>({default:()=>null}));
beforeEach(()=>{state.user={id:'current-manager',role:'manager',permissions:{view_users:true,manage_users:false,view_operators:false,manage_operators:false,schedule_reports:false}};state.me.mockResolvedValue({id:'old-admin',role:'admin'});state.listProps=null;});
function page(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><Users/></MemoryRouter></QueryClientProvider>);}
describe('ações de Usuários usam a autorização da sessão atual',()=>{
 it('does not inherit admin controls from another cached or asynchronous me response',async()=>{
  page();expect(await screen.findByText('Lista somente consulta · current-manager')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Cadastrar usuário/})).toBeNull();
  expect(screen.queryByText('Painel administrativo de setores')).toBeNull();
 });
 it('controls account search in the page header and locks it while the selected account has an active draft',async()=>{
  state.user={id:'current-admin',role:'admin',permissions:{}};
  page();await screen.findByText('Lista edição · current-admin');
  const search=screen.getByRole('textbox',{name:'Buscar contas',exact:true});
  expect(search).toBeEnabled();
  fireEvent.change(search,{target:{value:'Pessoa sintética'}});
  expect(state.listProps.searchQuery).toBe('Pessoa sintética');
  act(()=>state.listProps.onEditingChange(true));
  expect(search).toBeDisabled();
  expect(search).toHaveValue('Pessoa sintética');
  act(()=>state.listProps.onEditingChange(false));
  expect(search).toBeEnabled();
  fireEvent.change(search,{target:{value:'Outra conta'}});
  expect(state.listProps.searchQuery).toBe('Outra conta');
 });
});
