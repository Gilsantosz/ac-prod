import {beforeEach,describe,it,expect,vi} from 'vitest';
const mocks=vi.hoisted(()=>({rpc:vi.fn(),scope:{id:'sector-a',generation:1,accountId:'actor-a'}}));
vi.mock('@/lib/supabaseClient',()=>({supabase:{rpc:mocks.rpc}}));
vi.mock('@/lib/sectorWorkspaceRuntime.mjs',()=>({getWorkspaceContext:()=>mocks.scope,workspaceError:()=>Object.assign(new Error('Setor mudou'),{code:'WORKSPACE_CHANGED'})}));
import {manualReportCommand} from './manualDailyReportService';
beforeEach(()=>{mocks.rpc.mockReset();mocks.scope={id:'sector-a',generation:1,accountId:'actor-a'};});
describe('manual report request identity and concurrency errors',()=>{
 it('keeps the existing RPC signature and does not create a write while reading',async()=>{
  const reply={sector_id:'sector-a',date:'2026-10-21',report:null,supervisors:[],supervisor_defaults:{}};
  mocks.rpc.mockResolvedValue({data:reply,error:null});
  expect(await manualReportCommand({date:'2026-10-21'})).toBe(reply);
  expect(mocks.rpc).toHaveBeenCalledWith('manual_daily_report_v1',{p_date:'2026-10-21',p_body:null,p_expected_revision:0,p_request_id:null});
 });
 it.each(['id','generation','accountId'])('rejects a late reply after %s changes',async key=>{
  mocks.rpc.mockImplementation(async()=>{mocks.scope={...mocks.scope,[key]:'changed'};return {data:{sector_id:'sector-a',date:'2026-10-21'},error:null};});
  await expect(manualReportCommand({date:'2026-10-21'})).rejects.toMatchObject({code:'WORKSPACE_CHANGED'});
 });
 it('preserves an exact stale code so only revision conflicts can enter a three-way merge',async()=>{
  mocks.rpc.mockResolvedValue({data:null,error:{code:'40001',message:'MANUAL_REPORT_STALE'}});
  await expect(manualReportCommand({date:'2026-10-21'})).rejects.toMatchObject({code:'MANUAL_REPORT_STALE'});
  mocks.rpc.mockResolvedValue({data:null,error:{code:'57014',message:'timeout'}});
  await expect(manualReportCommand({date:'2026-10-21'})).rejects.toMatchObject({code:'57014'});
 });
 it('propagates the abort signal and rejects another date or sector response',async()=>{
  const signal=new AbortController().signal,abortSignal=vi.fn(()=>Promise.resolve({data:{sector_id:'sector-a',date:'2026-10-22'},error:null}));
  mocks.rpc.mockReturnValue({abortSignal});
  await expect(manualReportCommand({date:'2026-10-21',signal})).rejects.toMatchObject({code:'WORKSPACE_CHANGED'});
  expect(abortSignal).toHaveBeenCalledWith(signal);
  mocks.rpc.mockResolvedValue({data:{sector_id:'sector-b',date:'2026-10-21'},error:null});
  await expect(manualReportCommand({date:'2026-10-21'})).rejects.toMatchObject({code:'WORKSPACE_CHANGED'});
 });
});
