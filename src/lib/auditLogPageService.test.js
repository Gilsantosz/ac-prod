import {beforeEach,describe,it,expect,vi} from 'vitest';
const state=vi.hoisted(()=>({scope:{id:'LSM',generation:1},rows:[],error:null,calls:[],after:null}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>state.scope}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{from(table){const q={};for(const method of ['select','order','range','eq','gte','lte','lt','or','ilike','maybeSingle','retry'])q[method]=(...args)=>{state.calls.push([table,method,...args]);return q;};q.abortSignal=async()=>{state.after?.();return {data:state.rows,error:state.error};};return q;}}}));
import {readSystemLogsPage,readIntegrityLogsPage,readSystemLogDetails} from './auditLogPageService';
beforeEach(()=>{state.scope={id:'LSM',generation:1};state.rows=[];state.error=null;state.calls=[];state.after=null;});
describe('bounded audit reads',()=>{
 it('uses a sentinel instead of counts and leaves large metadata to the explicit detail read',async()=>{
  state.rows=Array.from({length:51},(_,id)=>({id}));const result=await readSystemLogsPage({page:2,search:'a,b(%)'});
  expect(result.rows).toHaveLength(50);expect(result.hasMore).toBe(true);
  expect(state.calls).toContainEqual(['system_audit_logs','range',100,150]);
  expect(state.calls).toContainEqual(['system_audit_logs','retry',false]);
  const select=state.calls.find(call=>call[1]==='select');expect(select[2]).not.toContain('metadata');expect(select).toHaveLength(3);
  expect(state.calls.find(call=>call[1]==='or')[2]).not.toMatch(/[()]/);
  state.calls=[];state.rows={id:'one',metadata:{example:true}};await readSystemLogDetails('one');
  expect(state.calls.find(call=>call[1]==='select')[2]).toContain('metadata');
 });
 it('paginates integrity records and keeps all chosen filters on the server',async()=>{
  state.rows=Array.from({length:101},(_,id)=>({id}));const result=await readIntegrityLogsPage({page:1,lot:'15944',piece:'ABC',status:'approved',dateFrom:'2026-10-01',dateTo:'2026-10-31'});
  expect(result.rows).toHaveLength(100);expect(result.hasMore).toBe(true);
  expect(state.calls).toContainEqual(['production_collection_events','range',100,200]);
  expect(state.calls).toContainEqual(['production_collection_events','eq','result_status','approved']);
  expect(state.calls).toContainEqual(['production_collection_events','lte','date','2026-10-31']);
 });
 it('rejects errors, cancellation and a changed workspace instead of returning an empty or stale list',async()=>{
  state.error={code:'57014'};await expect(readIntegrityLogsPage()).rejects.toThrow('Não foi possível');
  state.error=null;state.after=()=>{state.scope={id:'CS',generation:2};};await expect(readSystemLogsPage()).rejects.toThrow('setor mudou');
  state.after=null;const controller=new AbortController();controller.abort();await expect(readSystemLogsPage({signal:controller.signal})).rejects.toThrow('cancelada');
 });
});

 it('includes the complete selected last day in server-side system-log reads',async()=>{
  await readSystemLogsPage({dateFrom:'2026-10-01',dateTo:'2026-10-31'});
  expect(state.calls).toContainEqual(['system_audit_logs','gte','created_at',new Date('2026-10-01T00:00:00').toISOString()]);
  expect(state.calls).toContainEqual(['system_audit_logs','lt','created_at',new Date('2026-11-01T00:00:00').toISOString()]);
  await expect(readSystemLogsPage({dateFrom:'2026-10-31',dateTo:'2026-10-01'})).rejects.toThrow('data final');
  await expect(readSystemLogsPage({dateTo:'2026-02-30'})).rejects.toThrow('data válida');
 });
