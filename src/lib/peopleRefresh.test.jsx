import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { refreshPeopleAfterSave, PEOPLE_REFRESH_STORAGE_KEY } from './peopleRefresh';
const state=vi.hoisted(()=>({scope:{id:'lsm',accountId:'admin',generation:1}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>state.scope}));
beforeEach(()=>localStorage.clear());
describe('propagation after registered team changes',()=>{
 it('refreshes active roster consumers and expires inactive pages while retaining form and unrelated production state',async()=>{
  const client=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  let people=['Ana'];
  const wrapper=({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const {result}=renderHook(()=>({
   team:useQuery({queryKey:['people-workspace','lsm'],queryFn:async()=>[...people]}),
   report:useQuery({queryKey:['manual-daily-report','lsm'],queryFn:async()=>({people:[...people]})}),
   directory:useQuery({queryKey:['people-team-directory','admin','lsm'],queryFn:async()=>[...people]}),
  }),{wrapper});
  client.setQueryData(['people-workspace','older-period'],['old']);
  client.setQueryData(['production','dashboard'],{produced:120});
  await waitFor(()=>expect(result.current.team.data).toEqual(['Ana']));
  people=['Ana','Bia'];
  await act(async()=>refreshPeopleAfterSave(client,{profileId:'supervisor'}));
  await waitFor(()=>expect(result.current.team.data).toEqual(['Ana','Bia']));
  expect(result.current.report.data.people).toEqual(['Ana','Bia']);
  expect(result.current.directory.data).toEqual(['Ana','Bia']);
  expect(client.getQueryState(['people-workspace','older-period']).isInvalidated).toBe(true);
  expect(client.getQueryData(['production','dashboard'])).toEqual({produced:120});
  expect(JSON.parse(localStorage.getItem(PEOPLE_REFRESH_STORAGE_KEY))).toEqual({sectorId:'lsm',profileId:'supervisor',nonce:expect.any(String)});
 });
 it('requests authoritative session revalidation only when editing the current account',async()=>{
  const client=new QueryClient(),listener=vi.fn();
  window.addEventListener('profile-permissions-changed',listener);
  try {
   await refreshPeopleAfterSave(client,{profileId:'other'});expect(listener).not.toHaveBeenCalled();
   await refreshPeopleAfterSave(client,{profileId:'admin'});expect(listener).toHaveBeenCalledOnce();
  }finally{window.removeEventListener('profile-permissions-changed',listener);}
 });
});
