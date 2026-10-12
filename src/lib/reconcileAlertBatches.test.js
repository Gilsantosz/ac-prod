import {describe,it,expect,vi} from 'vitest';
import {reconcileAlertBatches} from './reconcileAlertBatches';
describe('complete alert reconciliation',()=>{
 it('persists all 567 conditions in bounded batches and resolves only at completion',async()=>{
  const alerts=Array.from({length:567},(_,i)=>({signature:`alert:${i}`}));
  const client={rpc:vi.fn(async(_name,args)=>({data:{success:true,detected_count:args.p_alerts.length,resolved_count:args.p_complete?2:0},error:null}))};
  const result=await reconcileAlertBatches(client,alerts,alerts.map(a=>a.signature));
  expect(client.rpc).toHaveBeenCalledTimes(12);
  expect(client.rpc.mock.calls.every(([name,args])=>name==='reconcile_mes_alert_batch_v1' && args.p_alerts.length<=50 && args.p_active_signatures.length===567)).toBe(true);
  expect(client.rpc.mock.calls.map(([,args])=>args.p_complete)).toEqual([...Array(11).fill(false),true]);
  expect(client.rpc.mock.calls.flatMap(([,args])=>args.p_alerts)).toEqual(alerts);
  expect(result).toEqual({success:true,detected_count:567,resolved_count:2,normalized_count:0});
 });
 it('stops after an interrupted batch without sending the completion signal',async()=>{
  const client={rpc:vi.fn().mockResolvedValueOnce({data:{success:true}}).mockResolvedValueOnce({error:new Error('Offline')})};
  await expect(reconcileAlertBatches(client,Array(151).fill({signature:'x'}),['x'])).rejects.toThrow('Offline');
  expect(client.rpc).toHaveBeenCalledTimes(2);
  expect(client.rpc.mock.calls.every(([,args])=>args.p_complete===false)).toBe(true);
 });
 it('stops when the sector changes and keeps the existing small diagnostic contract',async()=>{
  const client={rpc:vi.fn().mockResolvedValue({data:{success:true,detected_count:1}})};
  const assertScope=vi.fn().mockImplementationOnce(()=>{}).mockImplementationOnce(()=>{throw new Error('Sector changed');});
  await expect(reconcileAlertBatches(client,Array(51).fill({signature:'x'}),['x'],assertScope)).rejects.toThrow('Sector changed');
  expect(client.rpc).toHaveBeenCalledTimes(1);
  client.rpc.mockClear();await reconcileAlertBatches(client,[],[]);
  expect(client.rpc).toHaveBeenCalledWith('reconcile_mes_alerts',{p_alerts:[],p_active_signatures:[]});
 });
});
it('pins every configured batch to the captured rule version, including an empty diagnostic',async()=>{
 const client={rpc:vi.fn(async(_name,args)=>({data:{success:true,detected_count:args.p_alerts.length}}))};
 await reconcileAlertBatches(client,Array(51).fill({signature:'x'}),['x'],()=>{},'revision-fingerprint');
 expect(client.rpc.mock.calls.map(([name,args])=>[name,args.p_complete,args.p_rules_version])).toEqual([['reconcile_mes_alert_config_batch_v1',false,'revision-fingerprint'],['reconcile_mes_alert_config_batch_v1',true,'revision-fingerprint']]);
 client.rpc.mockClear();await reconcileAlertBatches(client,[],[],()=>{},'revision-fingerprint');expect(client.rpc.mock.calls[0][1].p_complete).toBe(true);
});
