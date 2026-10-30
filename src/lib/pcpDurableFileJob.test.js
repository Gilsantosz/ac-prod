import { webcrypto } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { runDurablePcpFileJob } from './pcpDurableFileJob';

beforeEach(() => { vi.stubGlobal('crypto',webcrypto); });
const target = () => {
 const bytes = new TextEncoder().encode('synthetic original');
 return { file: {size:bytes.byteLength,arrayBuffer:vi.fn(async()=>bytes.buffer)},preview:{validRows:Array.from({length:51},(_,i)=>({row_number:i+1,barcode:`000${i}`})),processed_rows:0} };
};
const receipt = patch => ({job_id:'job-a',kind:'pcp',batch_id:'batch-a',durable:true,total:51,processed:0,state:'queued',...patch});
const apiFor = () => ({begin:vi.fn(async()=>receipt({state:'receiving',durable:false})),stage:vi.fn(async()=>receipt({state:'receiving',durable:false})),accept:vi.fn(async()=>receipt()),get:vi.fn(async()=>receipt({state:'completed',processed:51}))});
const run = (item,api,options={}) => runDurablePcpFileJob({item,api,batchId:'batch-a',sectorId:'sector-a',assertCurrent:vi.fn(),shouldPause:()=>false,checkpoint:vi.fn(async()=>{}),wait:vi.fn(async()=>{}),...options});

describe('PCP durable transfer and receipt observer',()=>{
 it('transfers bytes and bounded normalized staging before durable acceptance, then only observes',async()=>{
  const item=target(),api=apiFor(),checkpoint=vi.fn(async()=>{});
  const result=await run(item,api,{checkpoint});
  expect(api.stage.mock.calls.map(call=>[call[1],call[2]])).toEqual([['original',0],['rows',0],['rows',1]]);
  expect(api.stage.mock.calls[1][4]).toHaveLength(50);expect(api.stage.mock.calls[2][4]).toHaveLength(1);
  expect(api.accept).toHaveBeenCalledOnce();expect(api.get).toHaveBeenCalledOnce();
  expect(api.begin.mock.calls[0][1]).toMatch(/^[a-f0-9]{64}$/);
  expect(item.preview).toMatchObject({durable_job_id:'job-a',committed:true,processed_rows:51});
  expect(result.state).toBe('completed');
  expect(checkpoint.mock.calls[0][0]).toMatchObject({phase:'receiving',durable:false});
  expect(checkpoint.mock.calls.at(-1)[0]).toMatchObject({phase:'server',durable:true});
 });
 it('resumes an accepted job without requiring local bytes or sending any production mutation',async()=>{
  const item=target(),api=apiFor();item.preview.durable_job_id='job-a';
  await run(item,api);
  expect(item.file.arrayBuffer).not.toHaveBeenCalled();expect(api.begin).not.toHaveBeenCalled();expect(api.stage).not.toHaveBeenCalled();expect(api.accept).not.toHaveBeenCalled();
  expect(item.preview.committed).toBe(true);
 });
 it('does not announce durability or completion without a sealed receipt',async()=>{
  const item=target(),api=apiFor();api.accept.mockResolvedValue(receipt({durable:false,state:'receiving'}));
  await expect(run(item,api)).rejects.toThrow('transferência permanece incompleta');
  expect(item.preview.committed).not.toBe(true);expect(api.get).not.toHaveBeenCalled();
 });
 it('requires the same original hash when resuming an incomplete transfer',async()=>{
  const item=target(),api=apiFor();item.preview.durable_job_id='job-a';item.preview.durable_file_hash='0'.repeat(64);
  api.get.mockResolvedValue(receipt({state:'receiving',durable:false}));
  await expect(run(item,api)).rejects.toThrow('diverge do hash');expect(api.stage).not.toHaveBeenCalled();
 });
 it('reports conflict without changing confirmed progress into false completion',async()=>{
  const item=target(),api=apiFor();item.preview.durable_job_id='job-a';api.get.mockResolvedValue(receipt({state:'conflict',processed:25,error:'Composição mudou.',error_code:'40001'}));
  await expect(run(item,api)).rejects.toMatchObject({code:'40001'});expect(item.preview.processed_rows).toBe(25);expect(item.preview.committed).not.toBe(true);
 });
});
