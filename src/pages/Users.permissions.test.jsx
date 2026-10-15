import { render,screen } from '@testing-library/react';
import { beforeEach,describe,expect,it,vi } from 'vitest';
import { QueryClient,QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import Users from './Users';
const state=vi.hoisted(()=>({user:null,me:vi.fn()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/lib/localDb',()=>({base44:{auth:{me:state.me},entities:{User:{list:async()=>[]},Cell:{list:async()=>[]},EmailRecipientGroup:{list:async()=>[]},ReportDeliveryHistory:{list:async()=>[]},ReportSchedule:{list:async()=>[]}}}}));
vi.mock('@/hooks/useReportContacts',()=>({useReportContacts:()=>({})}));
vi.mock('@/components/sectors/AccountSectorAccessPanel',()=>({default:()=> <p>Painel administrativo de setores</p>}));
vi.mock('@/components/users/CreateUserModal',()=>({default:()=>null}));
vi.mock('@/components/users/UserList',()=>({default:({readOnly,currentUser})=> <p>Lista {readOnly?'somente consulta':'edição'} · {currentUser?.id}</p>}));
vi.mock('@/components/users/ReportRecipients',()=>({ReportRecipientsPanel:()=>null}));
vi.mock('@/components/users/TelegramReportControls',()=>({default:()=>null}));
vi.mock('@/components/users/ReportGroupsPanel',()=>({default:()=>null}));
vi.mock('@/components/users/ReportSchedulesManager',()=>({default:()=>null}));
beforeEach(()=>{state.user={id:'current-manager',role:'manager',permissions:{view_users:true,manage_users:false,view_operators:false,manage_operators:false,schedule_reports:false}};state.me.mockResolvedValue({id:'old-admin',role:'admin'});});
function page(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><Users/></MemoryRouter></QueryClientProvider>);}
describe('ações de Usuários usam a autorização da sessão atual',()=>{
 it('does not inherit admin controls from another cached or asynchronous me response',async()=>{
  page();expect(await screen.findByText('Lista somente consulta · current-manager')).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:/Cadastrar usuário/})).toBeNull();
  expect(screen.queryByText('Painel administrativo de setores')).toBeNull();
 });
});
