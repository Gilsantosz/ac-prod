import React from 'react';
import { act,cleanup,renderHook } from '@testing-library/react';
import { QueryClient,QueryClientProvider,focusManager } from '@tanstack/react-query';
import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest';

const calls=vi.hoisted(()=>({revision:vi.fn(),page:vi.fn(),missing:vi.fn()}));
vi.mock('@/lib/orderConsultationService',()=>({
  assertOrderConsultationRevision:calls.revision,
  loadOrderConsultationPage:calls.page,
  loadOrderConsultationMissingPage:calls.missing,
}));
import {usePagedConsultation} from './usePagedConsultation';
import { consultationViewRequestKey } from '@/lib/orderConsultationViewRequest';

const clients=new Set();
const filters={category:'all',status:'all',population:'original',measureSearch:'',descriptionSearch:''};
function mount(patch={}){
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:Infinity}}});clients.add(client);
  const props={enabled:true,sector:{accountId:'actor-a',id:'sector-a',generation:1},kind:'general_lot',id:'batch-a',
    summary:{found:true,revision:'revision-1',summary_by_population:{original:{records:1000,quantity:1000}}},
    missingOnly:false,filters,page:1,pageSize:50,setPage:vi.fn(),refresh:vi.fn(),...patch};
  const wrapper=({children})=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return {...renderHook(value=>usePagedConsultation(value),{initialProps:props,wrapper}),props,client};
}
async function tick(ms=0){await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});}
beforeEach(()=>{
  vi.useFakeTimers();focusManager.setFocused(true);vi.spyOn(Math,'random').mockReturnValue(0.5);
  calls.revision.mockResolvedValue({found:true,revision:'revision-1'});
  calls.page.mockResolvedValue({revision:'revision-1',rows:[],has_more:false,next_after:null});
  calls.missing.mockResolvedValue({revision:'revision-1',rows:[],has_more:false,next_after:null});
});
afterEach(()=>{cleanup();for(const client of clients)client.clear();clients.clear();focusManager.setFocused(undefined);vi.useRealTimers();});

describe('active consultation revision polling',()=>{
  it('keeps a confirmed page interactive during recovery and exposes a real refresh failure',async()=>{
    let finish;
    const refresh=vi.fn(()=>new Promise(resolve=>{finish=resolve;}));
    const hook=mount({refresh,summary:{found:true,revision:'revision-1',initial_missing:false,
      initial_page:{revision:'revision-1',rows:[{id:'piece'}],has_more:false},
      summary_by_population:{original:{records:1,quantity:1}}}});
    await tick(10);
    calls.revision.mockRejectedValueOnce(Object.assign(new Error('changed'),{revisionChanged:true}));
    await tick(10200);
    expect(hook.result.current.isRefreshing).toBe(true);
    expect(hook.result.current.view.rows.map(row=>row.id)).toEqual(['piece']);
    const error=new Error('Conexão indisponível');
    await act(async()=>finish({error}));await tick(1);
    expect(hook.result.current.isRefreshing).toBe(false);
    expect(hook.result.current.recoveryError).toBe(error);
    expect(hook.result.current.view.rows.map(row=>row.id)).toEqual(['piece']);
  });
  it('does not silently retain a changed page forever when recovery returns the rejected revision',async()=>{
    const hook=mount({refresh:vi.fn().mockResolvedValue({data:{revision:'revision-1'}}),summary:{found:true,revision:'revision-1',initial_missing:false,
      initial_page:{revision:'revision-1',rows:[{id:'piece'}],has_more:false},
      summary_by_population:{original:{records:1,quantity:1}}}});await tick(10);
    calls.revision.mockRejectedValueOnce(Object.assign(new Error('changed'),{revisionChanged:true}));
    await tick(10200);
    expect(hook.result.current.isRefreshing).toBe(false);
    expect(hook.result.current.recoveryError.message).toContain('Tente novamente');
  });
  it('shows an atomic filtered refresh without replaying a stale page or immediately chasing the next revision',async()=>{
    const currentFilters={...filters,status:'pending',routeMode:'required'};
    const atomicSummary=revision=>({found:true,revision,summary_by_population:{original:{records:1000,quantity:1000}},
      initial_request_key:consultationViewRequestKey({filters:currentFilters,pageSize:50}),initial_missing:false,
      initial_page:{revision,rows:[{id:'piece',progress:{state:'pending'}}],has_more:false,next_after:null,filtered_records:1,filtered_quantity:1}});
    const hook=mount({filters:currentFilters,summary:atomicSummary('revision-1')});await tick(10);
    expect(calls.page).not.toHaveBeenCalled();expect(calls.revision).not.toHaveBeenCalled();
    expect(hook.result.current.view.filtered_records).toBe(1);
    calls.revision.mockRejectedValueOnce(Object.assign(new Error('changed'),{revisionChanged:true}));
    await tick(10200);expect(hook.props.refresh).toHaveBeenCalledOnce();
    hook.rerender({...hook.props,summary:atomicSummary('revision-2')});await tick(10);
    expect(hook.result.current.view.revision).toBe('revision-2');
    expect(hook.result.current.isRetainingView).toBe(false);
    expect(calls.page).not.toHaveBeenCalled();expect(calls.revision).toHaveBeenCalledOnce();
    await tick(10000);expect(calls.revision).toHaveBeenCalledOnce();
  });
  it('does not seed an atomic page into different filters',async()=>{
    const hook=mount({summary:{found:true,revision:'revision-1',summary_by_population:{original:{records:1,quantity:1}},
      initial_request_key:consultationViewRequestKey({filters:{...filters,status:'pending'}}),
      initial_page:{revision:'revision-1',rows:[{id:'wrong-filter'}]}}});await tick(10);
    expect(calls.page).toHaveBeenCalledOnce();
    expect(hook.result.current.result.rows).toEqual([]);
  });
  it('polls the lightweight resource every 10.2s while leaving page reads demand-led',async()=>{
    mount();await tick();expect(calls.revision).toHaveBeenCalledTimes(1);expect(calls.page).toHaveBeenCalledTimes(1);
    await tick(10199);expect(calls.revision).toHaveBeenCalledTimes(1);
    await tick(1);expect(calls.revision).toHaveBeenCalledTimes(2);
    await tick(10200);expect(calls.revision).toHaveBeenCalledTimes(3);expect(calls.page).toHaveBeenCalledTimes(1);expect(calls.missing).not.toHaveBeenCalled();
  });
  it('suspends recurring reads while hidden or disabled and clears them on unmount',async()=>{
    const hook=mount();await tick();focusManager.setFocused(false);
    await tick(12300);expect(calls.revision).toHaveBeenCalledTimes(1);
    focusManager.setFocused(true);await tick(10200);expect(calls.revision).toHaveBeenCalledTimes(2);
    hook.rerender({...hook.props,enabled:false});await tick(12300);expect(calls.revision).toHaveBeenCalledTimes(2);
    hook.rerender(hook.props);await tick();const beforeUnmount=calls.revision.mock.calls.length;
    hook.unmount();await tick(12300);expect(calls.revision).toHaveBeenCalledTimes(beforeUnmount);
  });
  it('restarts a changed revision once and prevents the old scope from polling after switch',async()=>{
    const hook=mount();await tick();calls.revision.mockRejectedValue(Object.assign(new Error('CONSULTATION_REVISION_CHANGED'),{code:'40001',revisionChanged:true}));
    await tick(10201);await tick(1);expect(hook.props.refresh).toHaveBeenCalledTimes(1);expect(hook.props.setPage).toHaveBeenCalledTimes(1);
    await tick(10200);expect(hook.props.refresh).toHaveBeenCalledTimes(1);
    calls.revision.mockResolvedValue({found:true,revision:'revision-2'});
    hook.rerender({...hook.props,id:'batch-b',summary:{...hook.props.summary,revision:'revision-2'}});await tick();
    const afterSwitch=calls.revision.mock.calls.length;await tick(10200);expect(calls.revision).toHaveBeenCalledTimes(afterSwitch+1);
    expect(calls.revision.mock.calls.at(-1)[0]).toEqual({kind:'general_lot',id:'batch-b',revision:'revision-2'});
  });
  it('holds rejected cursors while the fresh summary is loading, including shared invalidations',async()=>{
    const changed=Object.assign(new Error('CONSULTATION_REVISION_CHANGED'),{code:'40001',revisionChanged:true});
    calls.page.mockRejectedValue(changed);
    const hook=mount({refresh:vi.fn(()=>new Promise(()=>{}))});await tick(10);
    expect(hook.props.refresh).toHaveBeenCalledOnce();
    expect(calls.page).toHaveBeenCalledOnce();
    expect(hook.result.current.view.page_pending).toBe(false);
    expect(hook.result.current.view.page_error).toContain('CONSULTATION_REVISION_CHANGED');
    await act(async()=>{await hook.client.invalidateQueries({queryKey:['order-consultation-page']});});
    hook.rerender({...hook.props,filters:{...filters,descriptionSearch:'painel'}});
    await tick(20000);
    expect(calls.page).toHaveBeenCalledOnce();
    expect(calls.revision).toHaveBeenCalledOnce();
  });
  it('resumes page reads when the summary supplies the new revision',async()=>{
    calls.page.mockRejectedValueOnce(Object.assign(new Error('changed'),{code:'40001',revisionChanged:true}));
    const hook=mount();await tick(10);
    calls.page.mockResolvedValue({revision:'revision-2',rows:[],has_more:false,next_after:null});
    calls.revision.mockResolvedValue({found:true,revision:'revision-2'});
    hook.rerender({...hook.props,summary:{...hook.props.summary,revision:'revision-2'}});await tick(10);
    expect(calls.page).toHaveBeenCalledTimes(2);
    expect(hook.result.current.result.revision).toBe('revision-2');
  });
  it('offers a bounded manual retry when a refresh failed to replace the old revision',async()=>{
    calls.page.mockRejectedValueOnce(Object.assign(new Error('changed'),{code:'40001',revisionChanged:true}));
    const hook=mount();await tick(10);
    calls.page.mockResolvedValue({revision:'revision-1',rows:[],has_more:false,next_after:null});
    await act(async()=>{await hook.result.current.retry();});await tick(10);
    expect(hook.result.current.query.isError).toBe(false);
    expect(calls.page).toHaveBeenCalledTimes(2);
    await tick(10200);expect(calls.revision).toHaveBeenCalledTimes(3);
  });
  it('reads filtered totals instead of seeding an unfiltered page for a piece search',async()=>{
    const summary={found:true,revision:'revision-1',initial_missing:false,
      initial_page:{revision:'revision-1',rows:[{id:'unfiltered'}]},summary_by_population:{original:{records:1000,quantity:1000}}};
    mount({summary,filters:{...filters,search:'12345678'}});await tick(10);
    expect(calls.page).toHaveBeenCalledOnce();
    expect(calls.page.mock.calls[0][0].includeTotals).toBe(true);
  });
});

