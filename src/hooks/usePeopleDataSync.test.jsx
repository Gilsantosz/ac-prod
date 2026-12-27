import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const state=vi.hoisted(()=>({user:{id:'admin'},scope:null,listeners:[],removed:vi.fn()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:state.user})}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>state.scope}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{channel:()=>{const channel={on:(_type,filter,callback)=>{state.listeners.push({filter,callback});return channel;},subscribe:()=>channel};return channel;},removeChannel:state.removed}}));
import { usePeopleDataSync } from './usePeopleDataSync';
import { PEOPLE_REFRESH_STORAGE_KEY } from '@/lib/peopleRefresh';
beforeEach(()=>{vi.useFakeTimers();state.user={id:'admin'};state.scope={id:'lsm',accountId:'admin',generation:1,active:true};state.listeners=[];state.removed.mockClear();});
afterEach(()=>vi.useRealTimers());
function mount(options={}){const client=new QueryClient();const invalidate=vi.spyOn(client,'invalidateQueries');const hook=renderHook(props=>usePeopleDataSync(props),{initialProps:options,wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});return{...hook,invalidate};}
describe('automatic people directory synchronization',()=>{
 it('keeps timed and cross-tab recovery without opening a socket on collection routes',async()=>{
  const {invalidate,unmount}=mount({realtimeEnabled:false});
  expect(state.listeners).toEqual([]);
  await act(async()=>vi.advanceTimersByTimeAsync(30000));expect(invalidate).toHaveBeenCalled();
  invalidate.mockClear();
  await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:PEOPLE_REFRESH_STORAGE_KEY,newValue:JSON.stringify({sectorId:'lsm',nonce:'confirmed-write'})})));
  expect(invalidate).toHaveBeenCalled();
  unmount();expect(state.removed).not.toHaveBeenCalled();
 });
 it('retires the socket on entry to collection and restores it when leaving',async()=>{
  const {rerender,unmount}=mount({realtimeEnabled:true});
  expect(state.listeners).toHaveLength(2);
  rerender({realtimeEnabled:false});expect(state.removed).toHaveBeenCalledOnce();
  state.listeners=[];rerender({realtimeEnabled:true});expect(state.listeners).toHaveLength(2);
  unmount();expect(state.removed).toHaveBeenCalledTimes(2);
 });
 it('receives saved team hints from another tab and refreshes the complete roster family',async()=>{
  const {invalidate,unmount}=mount();
  await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:PEOPLE_REFRESH_STORAGE_KEY,newValue:JSON.stringify({sectorId:'lsm',profileId:'supervisor',nonce:'confirmed-write'})})));
  expect(invalidate).toHaveBeenCalledWith({queryKey:['manual-daily-report']},{cancelRefetch:false});
  expect(invalidate).toHaveBeenCalledWith({queryKey:['people-workspace']},{cancelRefetch:false});
  unmount();expect(state.removed).toHaveBeenCalledOnce();
 });
 it('revalidates the own profile on a server notification without accepting permission data from the event',async()=>{
  const {invalidate,unmount}=mount(),auth=vi.fn();window.addEventListener('profile-permissions-changed',auth);
  try {
   expect(state.listeners[0].filter).toMatchObject({table:'profiles',filter:'id=eq.admin'});
   await act(async()=>state.listeners[0].callback({new:{permissions:{manage_users:true}}}));
   expect(auth).toHaveBeenCalledOnce();expect(invalidate).toHaveBeenCalled();
  }finally{window.removeEventListener('profile-permissions-changed',auth);unmount();}
 });
 it('recovers missed events automatically and ignores a retired sector subscription',async()=>{
  const {invalidate,unmount}=mount();
  await act(async()=>vi.advanceTimersByTimeAsync(30000));expect(invalidate).toHaveBeenCalled();
  invalidate.mockClear();state.scope={...state.scope,id:'cs',generation:2};
  await act(async()=>state.listeners[1].callback());expect(invalidate).not.toHaveBeenCalled();
  unmount();await act(async()=>vi.advanceTimersByTimeAsync(30000));expect(invalidate).not.toHaveBeenCalled();
 });
 it('ignores unrelated sectors and anonymous sessions',async()=>{
  const {invalidate,unmount}=mount();
  await act(async()=>window.dispatchEvent(new StorageEvent('storage',{key:PEOPLE_REFRESH_STORAGE_KEY,newValue:JSON.stringify({sectorId:'foreign',nonce:'unrelated'})})));
  expect(invalidate).not.toHaveBeenCalled();unmount();state.user=null;state.listeners=[];
  const anonymous=mount();expect(state.listeners).toEqual([]);anonymous.unmount();
 });
});

it('timed recovery does not invalidate production, users, profiles, goals or reporting', async () => {
  const { invalidate, unmount } = mount();
  await act(async () => vi.advanceTimersByTimeAsync(30000));
  const families = invalidate.mock.calls.map(([query]) => query.queryKey[0]);
  expect(families).toEqual(['people-workspace', 'people-resources', 'people-lsm-source']);
  unmount();
});
