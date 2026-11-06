import { describe,it,expect } from 'vitest';
import { zipSync,strToU8 } from 'fflate';
import { File } from 'node:buffer';
import { expandReferenceSelection,referenceRelativePath } from './pieceReferenceArchive.mjs';
const file=(name,data,path)=>{
 const result=new File([data],name);
 if(path)Object.defineProperty(result,'webkitRelativePath',{value:path});
 return result;
};
const archive=(entries,name='technical.zip',level=6)=>file(name,zipSync(Object.fromEntries(Object.entries(entries).map(([name,text])=>[name,typeof text==='string'?strToU8(text):text])),{level}));
describe('bounded technical reference ZIP ingestion',()=>{
 it('preserves nested paths, exact A/B suffixes and equal basenames in distinct folders',async()=>{
  const result=await expandReferenceSelection([archive({'faceA/partA.cix':'first','faceB/partB.cix':'second','rev1/part.xml':'one','rev2/part.xml':'two'})]);
  expect(result.rejected).toEqual([]);expect(result.accepted).toHaveLength(4);
  expect(result.accepted.map(f=>f.webkitRelativePath)).toEqual(['technical/faceA/partA.cix','technical/faceB/partB.cix','technical/rev1/part.xml','technical/rev2/part.xml']);
  const content=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsText(result.accepted[0]);});
  expect(content).toBe('first');
 });
 it('keeps direct File objects and rejects paths rather than resolving traversal',async()=>{
  const original=file('drawing.bmp','data','originals/drawing.bmp');
  const result=await expandReferenceSelection([original]);expect(result.accepted[0]).toBe(original);
  for(const name of ['../secret.cix','/absolute.cix','C:\\secret.cix','folder/../secret.cix','folder//name'])expect(()=>referenceRelativePath(name)).toThrow();
  expect((await expandReferenceSelection([archive({'../escape.cix':'data'})])).accepted).toEqual([]);
 });
 it('rejects encrypted, ZIP64, mismatched CRC and compression bombs',async()=>{
  const base=zipSync({'source.cix':strToU8('safe content')},{level:0});
  for(const kind of ['encrypted','zip64','zip64-local-version','crc']){
   const bytes=base.slice(),view=new DataView(bytes.buffer);
   if(kind==='encrypted')view.setUint16(6,1,true);
   if(kind==='zip64')view.setUint16(bytes.length-22+10,0xffff,true);
   if(kind==='zip64-local-version')view.setUint16(4,45,true);
   if(kind==='crc')bytes[30+'source.cix'.length]^=0xff;
   const result=await expandReferenceSelection([file('unsafe.zip',bytes)]);
   expect(result.accepted).toEqual([]);expect(result.rejected).toHaveLength(1);
  }
  const bomb=archive({'huge.txt':'0'.repeat(200000)});
  expect((await expandReferenceSelection([bomb])).rejected[0].reason).toMatch(/razão/);
 });
 it('does not accept executable references or recursively expand nested archives',async()=>{
  const result=await expandReferenceSelection([archive({'program.cix':'source','run.exe':'binary','nested.zip':'PK'})]);
  expect(result.accepted).toHaveLength(1);expect(result.rejected).toHaveLength(2);
 });
 it('rejects duplicate canonical paths across a folder and a ZIP without choosing the first',async()=>{
  const zip=archive({'partA.cix':'revision2'}),direct=file('partA.cix','revision1','technical/partA.cix');
  const result=await expandReferenceSelection([zip,direct]);
  expect(result.accepted).toEqual([]);expect(result.rejected).toHaveLength(2);
 });
 it('enforces entry sizes and cumulative selection bounds before expansion',async()=>{
  const many=archive({'a.cix':'1234','b.cix':'5678'});
  expect((await expandReferenceSelection([many],{limits:{files:1}})).accepted).toEqual([]);
  expect((await expandReferenceSelection([many],{limits:{archiveFiles:1}})).accepted).toEqual([]);
  expect((await expandReferenceSelection([many],{limits:{totalBytes:7}})).accepted).toEqual([]);
  expect((await expandReferenceSelection([file('direct.cix','123456')],{limits:{fileBytes:5}})).accepted).toEqual([]);
 });
 it('accepts a representative archive above one thousand files within both byte bounds',async()=>{
  const entries=Object.fromEntries(Array.from({length:1217},(_,i)=>[`parts/anonymous-${i}.cix`,`source-${i}`]));
  const result=await expandReferenceSelection([archive(entries)]);
  expect(result.accepted).toHaveLength(1217);expect(result.rejected).toEqual([]);
  expect(result.stats.bytes).toBeLessThan(256*1024*1024);
 });
});
