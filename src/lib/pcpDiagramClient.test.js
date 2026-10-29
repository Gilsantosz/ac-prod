import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPcpDiagramInspector } from './pcpDiagramClient';

const inspectors=[];
const analysis={status:'detected',sides:['top'],horizontal_axis:0};
const rows=[{width:210,height:540}];
function harness(options={}) {
  const workers=[];
  const createWorker=vi.fn(()=>{const w={postMessage:vi.fn(),terminate:vi.fn()};workers.push(w);return w;});
  const client=createPcpDiagramInspector({createWorker,...options});inspectors.push(client);
  return {client,workers,createWorker,reply:(worker,value=analysis)=>worker.onmessage({data:{id:worker.postMessage.mock.lastCall[0].id,analysis:value}})};
}
afterEach(()=>{inspectors.splice(0).forEach(client=>client.dispose());vi.useRealTimers();});

describe('B1 inspection worker',()=>{
  it('queues bounded work in one reusable worker and caches by File plus dimensions',async()=>{
    const {client,workers,createWorker,reply}=harness();
    const file=new File(['drawing'],'same.bmp');
    const first=client.inspect(file,rows),second=client.inspect(new File(['drawing2'],'other.bmp'),rows);
    expect(createWorker).toHaveBeenCalledTimes(1);expect(workers[0].postMessage).toHaveBeenCalledTimes(1);
    reply(workers[0]); await expect(first).resolves.toEqual(analysis);
    expect(workers[0].postMessage).toHaveBeenCalledTimes(2);reply(workers[0]);await second;
    expect(await client.inspect(file,[{width:210,height:540,quantity:50}])).toEqual(analysis);
    expect(workers[0].postMessage).toHaveBeenCalledTimes(2);
    const different=client.inspect(file,[{width:211,height:540}]);reply(workers[0]);await different;
    expect(workers[0].postMessage).toHaveBeenCalledTimes(3);
  });
  it('only sends unique dimensions and preserves the first-row tolerance semantics',async()=>{
    const {client,workers,reply}=harness();
    const file=new File(['x'],'same.bmp');
    const promise=client.inspect(file,[{width:210.015,height:540,customer:'private'},...Array.from({length:1000},()=>({width:210,height:540})),{width:210.03,height:540}]);
    expect(workers[0].postMessage.mock.lastCall[0].rows).toEqual([{width:210.015,height:540},{width:210,height:540},{width:210.03,height:540}]);
    reply(workers[0]);await promise;
  });
  it('aborts a preview without discarding another queued upload and ignores late worker replies',async()=>{
    const {client,workers,reply}=harness();const controller=new AbortController();
    const preview=client.inspect(new File(['x'],'preview.bmp'),rows,{signal:controller.signal});
    const rejected=expect(preview).rejects.toMatchObject({name:'AbortError'});
    const upload=client.inspect(new File(['y'],'upload.bmp'),rows);
    controller.abort();await rejected;
    expect(workers[0].terminate).toHaveBeenCalledOnce();expect(workers).toHaveLength(2);
    workers[0].onerror({preventDefault:vi.fn()});
    expect(workers[1].terminate).not.toHaveBeenCalled();
    reply(workers[0],{status:'pending'});reply(workers[1]);await expect(upload).resolves.toEqual(analysis);
  });
  it('cancels a queued task and never dispatches its file',async()=>{
    const {client,workers,reply}=harness();const controller=new AbortController();
    const first=client.inspect(new File(['x'],'first.bmp'),rows);
    const queued=client.inspect(new File(['y'],'queued.bmp'),rows,{signal:controller.signal});
    const rejected=expect(queued).rejects.toMatchObject({name:'AbortError'});controller.abort();await rejected;
    reply(workers[0]);await first;expect(workers[0].postMessage).toHaveBeenCalledOnce();
  });
  it('falls back with a browser turn when workers are unavailable and caches the successful result',async()=>{
    const inspect=vi.fn().mockResolvedValue(analysis),yieldControl=vi.fn().mockResolvedValue();
    const {client}=harness({createWorker:()=>null,inspect,yieldControl});const file=new File(['x'],'fallback.bmp');
    expect(await client.inspect(file,rows)).toEqual(analysis);expect(await client.inspect(file,rows)).toEqual(analysis);
    expect(yieldControl).toHaveBeenCalledOnce();expect(inspect).toHaveBeenCalledOnce();
  });
  it('uses the compatible canvas fallback only when the worker cannot decode that format',async()=>{
    const inspect=vi.fn().mockResolvedValue(analysis);const {client,workers}=harness({inspect,yieldControl:async()=>{}});
    const promise=client.inspect(new File(['x'],'legacy.png'),rows);
    workers[0].onmessage({data:{id:workers[0].postMessage.mock.lastCall[0].id,error:{code:'DIAGRAM_CANVAS_UNAVAILABLE',message:'canvas'}}});
    await expect(promise).resolves.toEqual(analysis);expect(inspect).toHaveBeenCalledOnce();
  });
  it('recovers from worker startup errors and bounds stuck work with a timeout',async()=>{
    const inspect=vi.fn().mockResolvedValue(analysis);const {client,workers}=harness({inspect,yieldControl:async()=>{}});
    const fallback=client.inspect(new File(['x'],'error.bmp'),rows);workers[0].onerror({preventDefault:vi.fn()});await fallback;
    expect(inspect).toHaveBeenCalledOnce();
    vi.useFakeTimers();const other=harness({timeoutMs:10});const file=new File(['x'],'timeout.bmp');
    const stuck=other.client.inspect(file,rows);const rejected=expect(stuck).rejects.toMatchObject({code:'DIAGRAM_TIMEOUT'});
    await vi.advanceTimersByTimeAsync(11);await rejected;
    expect(other.client.getCached(file,rows)).toBeUndefined();expect(other.workers[0].terminate).toHaveBeenCalledOnce();
  });
  it('shares duplicate print work without changing the analysis-only cache or worker budget', async()=>{
    const {client,workers,reply}=harness();const file=new File(['x'],'vector.bmp');
    const vector={...analysis,vector:{width:100,height:200,rects:[[0,0,100,1]]}};
    const first=client.inspect(file,rows,{includeVector:true}),second=client.inspect(file,rows,{includeVector:true});
    expect(first).toBe(second);expect(workers[0].postMessage).toHaveBeenCalledOnce();
    expect(workers[0].postMessage.mock.lastCall[0]).toMatchObject({includeVector:true,rows});
    reply(workers[0],vector);expect(await first).toEqual(vector);
    expect(client.getCached(file,rows,{includeVector:true})).toEqual(vector);
    expect(client.getCached(file,rows)).toBeUndefined();
    const preview=client.inspect(file,rows);expect(workers[0].postMessage).toHaveBeenCalledTimes(2);
    expect(workers[0].postMessage.mock.lastCall[0]).not.toHaveProperty('includeVector');reply(workers[0]);
    expect(await preview).toEqual(analysis);
  });
  it('a cancelled preview cannot cancel another vector request using the same File',async()=>{
    const {client,workers,reply}=harness();const file=new File(['x'],'shared.bmp'),controller=new AbortController();
    const preview=client.inspect(file,rows,{signal:controller.signal,includeVector:true});
    const rejected=expect(preview).rejects.toMatchObject({name:'AbortError'});
    const print=client.inspect(file,rows,{includeVector:true});controller.abort();await rejected;
    expect(workers).toHaveLength(2);reply(workers[1],{...analysis,vector:{width:1,height:1,rects:[[0,0,1,1]]}});
    expect((await print).vector.rects).toEqual([[0,0,1,1]]);
  });
  it('uses the same vector result in the compatible fallback after yielding',async()=>{
    const result={...analysis,vector:{width:2,height:3,rects:[[0,0,2,1],[1,1,1,2]]}};
    const inspect=vi.fn().mockResolvedValue(analysis),inspectVector=vi.fn().mockResolvedValue(result),yieldControl=vi.fn(async()=>{});
    const {client}=harness({createWorker:()=>null,inspect,inspectVector,yieldControl});
    const file=new File(['x'],'fallback-vector.bmp');
    expect(await client.inspect(file,rows,{includeVector:true})).toEqual(result);
    expect(await client.inspect(file,rows,{includeVector:true})).toEqual(result);
    expect(inspectVector).toHaveBeenCalledOnce();expect(inspect).not.toHaveBeenCalled();expect(yieldControl).toHaveBeenCalledOnce();
  });
  it('bounds retained geometry/vector variants for a File held throughout a long upload',async()=>{
    const inspect=vi.fn().mockResolvedValue(analysis);
    const {client}=harness({createWorker:()=>null,inspect,yieldControl:async()=>{}}),file=new File(['x'],'shared.bmp');
    for(let width=210;width<216;width++)await client.inspect(file,[{width,height:540}]);
    expect(client.getCached(file,[{width:210,height:540}])).toBeUndefined();
    expect(client.getCached(file,[{width:215,height:540}])).toEqual(analysis);
    expect(inspect).toHaveBeenCalledTimes(6);
  });
  it('shares one signature/hash task per immutable File on the same CPU worker as B1',async()=>{
    const {client,workers,reply}=harness();const file=new File(['x'],'shared.bmp');
    const first=client.inspectFile(file),second=client.inspectFile(file);
    expect(first).toBe(second);expect(workers[0].postMessage).toHaveBeenCalledOnce();
    const message=workers[0].postMessage.mock.lastCall[0];expect(message.operation).toBe('file');
    reply(workers[0],{sha256:'exact',contentType:'image/bmp'});await first;
    const b1=client.inspect(file,rows);expect(workers[0].postMessage.mock.lastCall[0].fileId).toBe(message.fileId);reply(workers[0]);await b1;
    expect(await client.inspectFile(file)).toEqual({sha256:'exact',contentType:'image/bmp'});expect(workers[0].postMessage).toHaveBeenCalledTimes(2);
    const other=client.inspectFile(new File(['x'],'shared.bmp'));
    expect(workers[0].postMessage.mock.lastCall[0].fileId).not.toBe(message.fileId);reply(workers[0],{sha256:'exact'});await other;
  });
  it('retries a failed file inspection and yields before compatible hashing without workers',async()=>{
    const inspectFile=vi.fn().mockRejectedValueOnce(new Error('read')).mockResolvedValue({sha256:'exact'}),yieldControl=vi.fn(async()=>{});
    const {client}=harness({createWorker:()=>null,inspectFile,yieldControl}),file=new File(['x'],'retry.bmp');
    await expect(client.inspectFile(file)).rejects.toThrow('read');expect(await client.inspectFile(file)).toEqual({sha256:'exact'});
    expect(inspectFile).toHaveBeenCalledTimes(2);expect(yieldControl).toHaveBeenCalledTimes(2);
  });
});

