import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
const mock = vi.hoisted(() => ({ rpc: vi.fn(), list: vi.fn(), events: vi.fn(), queue: vi.fn(), channels: vi.fn(), logout: vi.fn(), user: { id:'user-a',role:'admin',active:true } }));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:mock.user})}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mock.rpc,removeAllChannels:mock.channels},supabaseProjectRef:'test-only'}));
vi.mock('@/lib/sectorService',()=>({getSectors:mock.list}));
vi.mock('@/lib/collectionEventQueue',()=>({getEventsByStatus:mock.events}));
vi.mock('@/lib/offlineQueue',()=>({getQueue:mock.queue}));
vi.mock('@/lib/operatorSessionService',()=>({clearOperatorSession:mock.logout}));
vi.mock('@/hooks/useProductionRealtimeSync',()=>({useProductionRealtimeSync:vi.fn()}));
import { SectorWorkspaceProvider, SectorWorkspaceRoute, SectorSwitcher, useSectorWorkspace } from './SectorWorkspace';
import { sectorRuntime } from '@/lib/sectorWorkspaceRuntime.mjs';
const lsm={id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',name:'LSM',active:true,updated_at:'1',cells:[{id:'cell-lsm',name:'Corte LSM'}],operator_ids:[]};
const cs={id:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',name:'CS',active:true,updated_at:'1',cells:[],operator_ids:[]};
function Page(){const scope=useSectorWorkspace();const location=useLocation();const data=useQuery({queryKey:['test-production'],enabled:!!scope.context,queryFn:()=>scope.context.name==='LSM'?['Pedido LSM']:[]});return <><SectorSwitcher compact /><span data-testid="page-sector">{scope.context?.name}</span><span data-testid="filters">{location.search}</span><input aria-label="Filtro local" defaultValue=""/>{data.data?.map(x=><p key={x}>{x}</p>)}{data.data?.length===0&&<p>Sem dados</p>}</>;}
function tree(path='/teste?pedido=antigo'){return <QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={[path]}><SectorWorkspaceProvider><Routes><Route element={<SectorWorkspaceRoute/>}><Route path="/teste" element={<Page/>}/><Route path="/configuracoes" element={<Page/>}/></Route></Routes></SectorWorkspaceProvider></MemoryRouter></QueryClientProvider>;}
function start(path){return render(tree(path));}
const select=async(id)=>{
 const name=`Entrar no setor ${id===lsm.id?'LSM':'CS'}`;
 await waitFor(()=>expect(screen.queryByRole('button',{name}) || screen.queryByRole('combobox',{name:'Trocar setor'})).not.toBeNull());
 const card=screen.queryByRole('button',{name});
 if(card){await waitFor(()=>expect(card).not.toBeDisabled());fireEvent.click(card);return;}
 await waitFor(()=>expect(screen.getByRole('combobox',{name:'Trocar setor'})).not.toBeDisabled());
 fireEvent.change(screen.getByRole('combobox',{name:'Trocar setor'}),{target:{value:id}});
};
beforeEach(()=>{vi.clearAllMocks();mock.user={id:'user-a',role:'admin',active:true};sessionStorage.clear();sectorRuntime.reset();mock.list.mockResolvedValue([lsm,cs]);mock.events.mockResolvedValue([]);mock.queue.mockReturnValue([]);mock.channels.mockResolvedValue([]);mock.logout.mockResolvedValue();mock.rpc.mockImplementation(async(name,args)=>({data:name==='get_workspace_release_v1'?{version:1}:args.p_sector_id===lsm.id?lsm:cs,error:null}));});
afterEach(()=>{cleanup();sectorRuntime.reset();});
describe('workspace integration',()=>{
 it('preserves only the alerts settings tab while discarding old sector identifiers',async()=>{start('/configuracoes?tab=alerts&rule=old&cell=Corte');await select(lsm.id);await screen.findByText('Pedido LSM');await select(cs.id);await screen.findByText('Sem dados');await waitFor(()=>expect(screen.getByTestId('filters')).toHaveTextContent('?tab=alerts'));expect(screen.getByTestId('filters')).not.toHaveTextContent('old');});
 it('does not mount operational pages until a sector is confirmed',async()=>{start();await screen.findByText('Escolha o setor de trabalho');expect(screen.queryByTestId('page-sector')).toBeNull();expect(mock.rpc).not.toHaveBeenCalled();});
 it('clears local filters, URLs, queries and old rows when switching to empty CS',async()=>{start();await select(lsm.id);await screen.findByText('Pedido LSM');fireEvent.change(screen.getByLabelText('Filtro local'),{target:{value:'antigo'}});await select(cs.id);await screen.findByText('Sem dados');expect(screen.queryByText('Pedido LSM')).toBeNull();expect(screen.getByLabelText('Filtro local')).toHaveValue('');await waitFor(()=>expect(screen.getByTestId('filters')).toBeEmptyDOMElement());expect(mock.logout).toHaveBeenCalledTimes(1);expect(sectorRuntime.snapshot().context.id).toBe(cs.id);});
 it('keeps the old scope and preserves pending collections when switching is refused',async()=>{start();await select(lsm.id);await screen.findByText('Pedido LSM');mock.events.mockImplementation(async status=>status==='pending'?[{sector_id:lsm.id}]:[]);await select(cs.id);await screen.findByRole('alert');expect(screen.getByTestId('page-sector')).toHaveTextContent('LSM');expect(mock.logout).not.toHaveBeenCalled();expect(mock.queue).toHaveBeenCalledWith({strict:true});});
 it('does not expose data from a server that has not installed isolation',async()=>{mock.rpc.mockResolvedValue({data:{version:0}});start();await select(lsm.id);await screen.findByRole('alert');expect(screen.queryByTestId('page-sector')).toBeNull();});
 it('hides all operational data when sector authorization is revoked',async()=>{start();await select(lsm.id);await screen.findByText('Pedido LSM');mock.list.mockResolvedValue([cs]);fireEvent(window,new Event('sector-grants-changed'));await screen.findByText('Escolha o setor de trabalho');expect(screen.queryByText('Pedido LSM')).toBeNull();expect(sectorRuntime.snapshot().context).toBeNull();});
 it('ignores a late validation after unmount',async()=>{let resolve;mock.rpc.mockImplementation(name=>name==='get_workspace_release_v1'?Promise.resolve({data:{version:1}}):new Promise(r=>{resolve=r}));const app=start();await select(lsm.id);await waitFor(()=>expect(resolve).toBeTypeOf('function'));app.unmount();resolve({data:lsm,error:null});await new Promise(r=>setTimeout(r,0));expect(sectorRuntime.snapshot().context).toBeNull();});
 it('logout/login removes old queries and does not reuse another account sector',async()=>{const app=start();await select(lsm.id);await screen.findByText('Pedido LSM');mock.user=null;app.rerender(tree());await waitFor(()=>expect(screen.queryByText('Pedido LSM')).toBeNull());expect(sectorRuntime.snapshot().context).toBeNull();mock.user={id:'user-b',role:'operator',active:true};app.rerender(tree());await screen.findByText('Escolha o setor de trabalho');await select(cs.id);await screen.findByText('Sem dados');expect(screen.queryByText('Pedido LSM')).toBeNull();expect(sectorRuntime.snapshot().context.accountId).toBe('user-b');});
 it('permission revision hides old data until server validation completes',async()=>{const app=start();await select(lsm.id);await screen.findByText('Pedido LSM');let resolve;mock.rpc.mockImplementation(name=>name==='get_workspace_release_v1'?Promise.resolve({data:{version:1}}):new Promise(r=>{resolve=r}));mock.user={...mock.user,permission_version:2};app.rerender(tree());await waitFor(()=>expect(resolve).toBeTypeOf('function'));expect(screen.queryByText('Pedido LSM')).toBeNull();resolve({data:lsm,error:null});await screen.findByText('Pedido LSM');});
 it.each(['processing','error'])('preserves %s captures and refuses switching',async status=>{start();await select(lsm.id);await screen.findByText('Pedido LSM');mock.events.mockImplementation(async value=>value===status?[{sector_id:lsm.id}]:[]);await select(cs.id);await screen.findByRole('alert');expect(screen.getByTestId('page-sector')).toHaveTextContent('LSM');expect(mock.logout).not.toHaveBeenCalled();});
});
