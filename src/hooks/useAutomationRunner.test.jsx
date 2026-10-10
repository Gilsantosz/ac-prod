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
function mount(fail=false, rows=[{id:'rule-synthetic',name:'Synthetic alert',active:true,metric:'produced',operator:'gt',threshold:1,action:'alert',cell:'Corte'}], previous=null){
 mock.from.mockImplementation(table=>{const q={select:()=>q,eq:vi.fn(()=>q),is:vi.fn(()=>q),lt:vi.fn(()=>q),gt:()=>q,or:()=>q,order:()=>q,limit:()=>q,maybeSingle:async()=>({data:previous}),range:async()=>fail?{error:new Error('Offline')}:{data:table==='automation_rules'?rows:[],count:rows.length}};return q;});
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
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({source:'automation',metadata:expect.objectContaining({type:'automation_rule'})}));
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
 it('interprets the existing stored drop rule and persists its measured baseline with an entry signature',async()=>{
  mock.create.mockResolvedValue({id:'saved-alert'});
  const rule={id:'legacy-drop',name:'Queda',trigger_type:'efficiency_drop',condition:'drop',action_type:'alert',threshold:'10',active:true};
  const {result}=mount(false,[rule],{id:'previous',produced:95,target:100});
  await result.current.run({id:'saved-entry',created_at:'2026-10-10T12:00:00Z',date:'2026-10-10',shift:'1',metric_unit:'pieces',cell:'Corte',produced:80,target:100});
  expect(mock.from).toHaveBeenCalledWith('production_entries');
  expect(mock.create).toHaveBeenCalledWith(expect.objectContaining({signature:'automation_rule:legacy-drop:saved-entry',rule_id:'legacy-drop',metadata:expect.objectContaining({value:15,previous_efficiency:95,entry_id:'saved-entry'})}));
 });
});
