import { describe, expect, it, vi } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { createPcpDiagramProcessor } from './pcpDiagramProcessor.mjs';
import { imageContentType, inspectImageBuffer } from './pcpImageInspection.mjs';

const rows = [{width:210,height:540}];
const analysis = {status:'detected',sides:['top'],horizontal_axis:0};
function harness(options={}) {
  const image={width:2,height:3,mask:new Uint8Array(6)};
  const decode=vi.fn(async()=>image),analyze=vi.fn(()=>analysis),trace=vi.fn(()=>({width:2,height:3,rects:[[0,0,2,1]]}));
  const inspect=vi.fn(async()=>({contentType:'image/bmp',sha256:'exact'}));
  const processor=createPcpDiagramProcessor({decode,analyze,trace,inspect,...options});
  const file={name:'A.BMP',size:8,arrayBuffer:vi.fn(async()=>new ArrayBuffer(8))};
  return {processor,file,decode,analyze,trace,inspect};
}
describe('bounded shared image decoding in the worker',()=>{
  it('reads one original buffer for signature/hash and decodes pixels once for B1 and vector',async()=>{
    const {processor,file,decode,analyze,trace}=harness();
    await processor.process({fileId:1,file,operation:'file'});
    expect(await processor.process({fileId:1,file,rows})).toEqual(analysis);
    const vector=await processor.process({fileId:1,file,rows,includeVector:true});
    expect(vector).toEqual({...analysis,vector:{width:2,height:3,rects:[[0,0,2,1]]}});
    expect(file.arrayBuffer).toHaveBeenCalledOnce();expect(decode).toHaveBeenCalledOnce();
    expect(decode.mock.calls[0][1].byteLength).toBe(8);expect(analyze).toHaveBeenCalledOnce();expect(trace).toHaveBeenCalledOnce();
  });
  it('uses the exact File id even when names and sizes are the same',async()=>{
    const {processor,file,decode}=harness();
    await processor.process({fileId:1,file,rows});await processor.process({fileId:2,file:{...file},rows});
    expect(decode).toHaveBeenCalledTimes(2);
  });
  it('keeps geometry-specific analysis without decoding pixels again',async()=>{
    const {processor,file,decode,analyze}=harness();
    await processor.process({fileId:1,file,rows});await processor.process({fileId:1,file,rows:[{width:211,height:540}]});
    expect(decode).toHaveBeenCalledOnce();expect(analyze).toHaveBeenCalledTimes(2);
  });
  it('evicts least recently used raw buffers by bytes and entries instead of retaining a directory',async()=>{
    const {processor,file,inspect}=harness({maxBytes:10,maxEntries:2});
    await processor.process({fileId:1,file,operation:'file'});await processor.process({fileId:2,file,operation:'file'});
    await processor.process({fileId:1,file,operation:'file'});expect(inspect).toHaveBeenCalledTimes(3);
    const other=harness({maxBytes:100,maxEntries:1});
    await other.processor.process({fileId:1,file:other.file,rows});await other.processor.process({fileId:2,file:other.file,rows});
    await other.processor.process({fileId:1,file:other.file,rows});expect(other.decode).toHaveBeenCalledTimes(3);
  });
  it('evicts failed work so a retry rereads the original file',async()=>{
    const {processor,file,inspect}=harness();inspect.mockRejectedValueOnce(new Error('failure'));
    await expect(processor.process({fileId:1,file,operation:'file'})).rejects.toThrow('failure');
    await processor.process({fileId:1,file,operation:'file'});expect(file.arrayBuffer).toHaveBeenCalledTimes(2);
  });
  it('preserves signature rules and hashes every original byte without a second header read',async()=>{
    const buffer=Uint8Array.from([137,80,78,71,13,10,26,10,0,255,42]).buffer;
    const file={name:'Example.PNG',size:buffer.byteLength};
    const oldCrypto=globalThis.crypto;Object.defineProperty(globalThis,'crypto',{configurable:true,value:webcrypto});
    try {
      expect(await inspectImageBuffer(file,buffer)).toEqual({contentType:'image/png',sha256:createHash('sha256').update(new Uint8Array(buffer)).digest('hex')});
      expect(()=>imageContentType({...file,name:'Example.JPG'},buffer)).toThrow('conteúdo');
      expect(()=>imageContentType({...file,size:11*1024*1024},buffer)).toThrow('10 MB');
    } finally {Object.defineProperty(globalThis,'crypto',{configurable:true,value:oldCrypto});}
  });
});
