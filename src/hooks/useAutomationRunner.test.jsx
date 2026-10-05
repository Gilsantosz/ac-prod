import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAutomationRunner } from './useAutomationRunner';
import { toast } from 'sonner';
const mock=vi.hoisted(()=>({create:vi.fn(),from:vi.fn()}));
vi.mock('@/lib/localDb',()=>({base44:{entities:{AlertLog:{create:mock.create},Occurrence:{create:vi.fn()}}}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{from:mock.from}}));
vi.mock('sonner',()=>({toast:{warning:vi.fn(),error:vi.fn(),info:vi.fn()}}));
let client;
afterEach(()=>{cleanup();client?.clear();vi.clearAllMocks();});
function mount(fail=false){
 const rows=[{id:'rule-synthetic',name:'Synthetic alert',active:true,metric:'produced',operator:'gt',threshold:1,action:'alert',cell:'Corte'}];
 mock.from.mockImplementation(()=>{const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>fail?{error:new Error('Offline')}:{data:rows,count:1}};return q;});
 client=new QueryClient({defaultOptions:{queries:{retry:false}}});
 return renderHook(()=>useAutomationRunner(),{wrapper:({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>});
}
describe('persisted automation alerts',()=>{
 it('waits for persistence before refreshing the bell and central',async()=>{
  let resolve;mock.create.mockImplementation(()=>new Promise(r=>{resolve=r;}));
  const {result}=mount();const invalidate=vi.spyOn(client,'invalidateQueries');
  const run=result.current.run({produced:2,cell:'Corte'});
  await waitFor(()=>expect(mock.create).toHaveBeenCalled());
  expect(invalidate).not.toHaveBeenCalled();resolve();await run;
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({source:'automation',metadata:{type:'automation_rule'}}));
  expect(invalidate).toHaveBeenCalledWith({queryKey:['unresolved-alerts-list']});
  expect(invalidate).toHaveBeenCalledWith({queryKey:['all-alerts-list']});
 });
 it('shows a persistence failure instead of silently losing a triggered alert',async()=>{
  mock.create.mockRejectedValue(new Error('Offline'));const {result}=mount();
  await result.current.run({produced:2,cell:'Corte'});
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('não foi salvo'));
 });
 it('does not evaluate an empty fallback when configured rules cannot be read',async()=>{
  const {result}=mount(true);await result.current.run({produced:2,cell:'Corte'});
  expect(mock.create).not.toHaveBeenCalled();
  expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('verificar as regras'));
 });
});
