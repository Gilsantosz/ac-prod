import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({saved:false,update:vi.fn(),user:{id:'admin',role:'admin',permissions:{}}}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs', async importOriginal => ({
  ...await importOriginal(),
  getWorkspaceContext: () => ({ id: 'lsm', accountId: 'admin', generation: 1 }),
}));
vi.mock('@/lib/localDb',()=>({base44:{auth:{me:async()=>state.user},users:{updateUser:state.update},entities:{User:{list:async()=>[]},Cell:{list:async()=>[]},EmailRecipientGroup:{list:async()=>[]},ReportDeliveryHistory:{list:async()=>[]},ReportSchedule:{list:async()=>[]}}}}));
vi.mock('@/hooks/useReportContacts',()=>({useReportContacts:()=>({})}));
vi.mock('@/components/sectors/AccountSectorAccessPanel',()=>({default:()=>null}));
vi.mock('@/components/users/CreateUserModal',()=>({default:()=>null}));
vi.mock('@/components/users/UserList',()=>({default:({onUpdate})=><button onClick={()=>void onUpdate('supervisor',{access_scope:{people_teams:{lsm:{mode:'shifts',shifts:['2º Turno']}}}})}>Salvar vínculo da equipe</button>}));
vi.mock('@/components/users/ReportRecipients',()=>({ReportRecipientsPanel:()=>null}));
vi.mock('@/components/users/TelegramReportControls',()=>({default:()=>null}));
vi.mock('@/components/users/ReportGroupsPanel',()=>({default:()=>null}));
vi.mock('@/components/users/ReportSchedulesManager',()=>({default:()=>null}));
import Users from './Users';
function Roster(){const {data=[]}=useQuery({queryKey:['people-workspace','lsm'],queryFn:async()=>state.saved?['Ana','Bia']:['Ana'],staleTime:Infinity});return <p>Equipe atual: {data.join(', ')}</p>;}
it('saving the user team re-fetches the registered roster through the actual Users mutation without reloading',async()=>{
 state.saved=false;state.update.mockImplementation(async()=>{state.saved=true;return{id:'supervisor'};});
 render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><Roster/><Users/></MemoryRouter></QueryClientProvider>);
 await screen.findByText('Equipe atual: Ana');fireEvent.click(screen.getByRole('button',{name:'Salvar vínculo da equipe'}));
 await waitFor(()=>expect(screen.getByText('Equipe atual: Ana, Bia')).toBeVisible());
 expect(state.update).toHaveBeenCalledOnce();
 expect(state.update.mock.calls[0][1].access_scope.people_teams.lsm.shifts).toEqual(['2º Turno']);
});
