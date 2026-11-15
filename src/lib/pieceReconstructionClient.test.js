import { describe, expect, it, vi } from 'vitest';
import { createPieceReconstructionClient } from './pieceReconstructionClient';
import { drawingDimensionReading } from './pieceDrawingDimensions';

describe('opened-piece background processing',()=>{
 it('cancels queued work without terminating a different piece and terminates a closed preview',async()=>{
  const workers=[];const client=createPieceReconstructionClient({createWorker:()=>{const w={postMessage:vi.fn(),terminate:vi.fn()};workers.push(w);return w;}});
  const a=new AbortController(),b=new AbortController();const first=client.run({kind:'drawing',piece:'A'},{signal:a.signal});
  const second=client.run({kind:'drawing',piece:'B'},{signal:b.signal});const rejected=expect(second).rejects.toMatchObject({name:'AbortError'});b.abort();await rejected;
  expect(workers).toHaveLength(1);expect(workers[0].terminate).not.toHaveBeenCalled();
  workers[0].onmessage({data:{result:{piece:'A'}}});expect(await first).toEqual({piece:'A'});expect(workers[0].terminate).toHaveBeenCalledOnce();
  const third=client.run({kind:'geometry'},{signal:a.signal});const cancelled=expect(third).rejects.toMatchObject({name:'AbortError'});a.abort();await cancelled;expect(workers[1].terminate).toHaveBeenCalledOnce();client.dispose();
 });
 it('never falls back to pixel processing in the UI when workers fail',async()=>{
  const client=createPieceReconstructionClient({createWorker:()=>{throw new Error('No worker');}});
  await expect(client.run({kind:'drawing'})).rejects.toThrow(/segundo plano/);client.dispose();
 });
 it('distinguishes dimension text from B1, arrows and ambiguous values',()=>{
  expect(drawingDimensionReading('350\nB1\nA',92,0,[350,152,15],{})).toMatchObject({value_mm:350,conflict:false,confirmed:false});
  expect(drawingDimensionReading('360',90,0,[350,152,15],{})).toMatchObject({value_mm:360,pcp_mm:350,conflict:true});
  expect(drawingDimensionReading('B1\n<< >>',90,0,[350,152,15],{}).value_mm).toBeNull();
  expect(drawingDimensionReading('350\n20',90,0,[350,152,15],{}).value_mm).toBeNull();
 });
});
