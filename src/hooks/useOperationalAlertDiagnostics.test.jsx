import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, cleanup, waitFor, act } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
const mock=vi.hoisted(()=>({user:{id:'admin',role:'admin',permission_version:1},context:{id:'LSM',generation:1},rpc:vi.fn(),run:vi.fn()}));
vi.mock('@/lib/AuthContext',()=>({useAuth:()=>({user:mock.user})}));
vi.mock('@/components/sectors/SectorWorkspace',()=>({useSectorWorkspace:()=>({context:mock.context})}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mock.rpc}}));
vi.mock('@/lib/operationalAlertService',()=>({runOperationalAlertDiagnostics:mock.run}));
import { useOperationalAlertDiagnostics } from './useOperationalAlertDiagnostics';
let client;
function mount(){client=new QueryClient({defaultOptions:{queries:{retry:false}}});return renderHook(()=>[useOperationalAlertDiagnostics(),useOperationalAlertDiagnostics()],{wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});}
afterEach(()=>{cleanup();client?.clear();vi.clearAllMocks();mock.context={id:'LSM',generation:1};});
describe('shared background alert detection',()=>{
 it('discovers alerts outside the central and coalesces simultaneous mounts',async()=>{
  mock.rpc.mockResolvedValue({data:true});mock.run.mockResolvedValue({success:true,alertsTriggeredCount:8});
  const {result}=mount();await waitFor(()=>expect(result.current[0].data?.alertsTriggeredCount).toBe(8));
  expect(mock.run).toHaveBeenCalledTimes(1);expect(result.current[1].data).toBe(result.current[0].data);
  expect(result.current[0].canDiagnose).toBe(true);
 });
 it('preserves the last confirmed diagnostic when a new attempt fails',async()=>{
  mock.rpc.mockResolvedValue({data:true});mock.run.mockResolvedValue({success:true,alertsTriggeredCount:8});
  const {result}=mount();await waitFor(()=>expect(result.current[0].isSuccess).toBe(true));
  mock.run.mockResolvedValue({success:false,error:'Origem incompleta'});
  await act(async()=>{await result.current[0].refetch();});
  await waitFor(()=>expect(result.current[0].error?.message).toBe('Origem incompleta'));expect(result.current[0].data.alertsTriggeredCount).toBe(8);
 });
 it('does not run a complete diagnostic for a restricted reader',async()=>{
  mock.rpc.mockResolvedValue({data:false});const {result}=mount();
  await waitFor(()=>expect(mock.rpc).toHaveBeenCalled());
  expect(result.current[0].canDiagnose).toBe(false);expect(mock.run).not.toHaveBeenCalled();
 });
 it('skips the full diagnostic when another tab of the sector already ran it',async()=>{
  mock.rpc.mockImplementation(async name=>({data:name==='claim_mes_alert_diagnostic_v1'?false:true}));
  mock.run.mockResolvedValue({success:true,alertsTriggeredCount:8});
  const {result}=mount();await waitFor(()=>expect(result.current[0].data?.skipped).toBe(true));
  expect(mock.run).not.toHaveBeenCalled();
  expect(mock.rpc).toHaveBeenCalledWith('claim_mes_alert_diagnostic_v1',{p_min_interval_seconds:240});
 });
 it('keeps running the diagnostic when the claim is unavailable',async()=>{
  mock.rpc.mockImplementation(async name=>name==='claim_mes_alert_diagnostic_v1'?{data:null,error:{code:'PGRST202'}}:{data:true});
  mock.run.mockResolvedValue({success:true,alertsTriggeredCount:3});
  const {result}=mount();await waitFor(()=>expect(result.current[0].data?.alertsTriggeredCount).toBe(3));
  expect(mock.run).toHaveBeenCalledTimes(1);
 });
});
