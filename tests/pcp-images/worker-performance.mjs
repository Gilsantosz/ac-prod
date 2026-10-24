import fs from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {Worker as Thread} from 'node:worker_threads';
import {performance} from 'node:perf_hooks';
import {inspectDiagram} from '../../src/lib/pcpDiagram.mjs';
import {createPcpDiagramInspector} from '../../src/lib/pcpDiagramClient.js';

const fixtures=JSON.parse(fs.readFileSync(new URL('./diagram-fixtures.json',import.meta.url)));
const fixture=fixtures[0],bytes=gunzipSync(Buffer.from(fixture.bmp_gzip_base64,'base64'));
const count=500,files=Array.from({length:count},(_,i)=>new File([bytes],`perf-${i}.bmp`,{type:'image/bmp'}));
const rows=[{width:fixture.dimensions[0],height:fixture.dimensions[1]}];
const workerUrl=new URL('../../src/lib/pcpDiagramWorker.js',import.meta.url).href;
let workers=0;
function createWorker(){
  workers++;
  const thread=new Thread(`const {parentPort}=require('node:worker_threads');globalThis.self={postMessage:value=>parentPort.postMessage(value)};import(${JSON.stringify(workerUrl)}).then(()=>parentPort.on('message',data=>self.onmessage({data})));`,{eval:true});
  const adapter={postMessage:value=>thread.postMessage(value),terminate:()=>thread.terminate()};
  thread.on('message',data=>adapter.onmessage?.({data}));thread.on('error',error=>adapter.onerror?.(error));return adapter;
}
async function measure(run){
  let ticks=0,maxLag=0,last=performance.now();
  const timer=setInterval(()=>{const now=performance.now();ticks++;maxLag=Math.max(maxLag,now-last-5);last=now;},5);
  const start=performance.now();await run();await new Promise(resolve=>setTimeout(resolve,10));clearInterval(timer);
  return {wallMs:Math.round(performance.now()-start),maxMainThreadLagMs:Math.round(maxLag),heartbeatTicks:ticks};
}
const baseline=await measure(async()=>{for(const file of files)await inspectDiagram(file,rows);});
const inspector=createPcpDiagramInspector({createWorker});
let recognized=0;
const background=await measure(async()=>{for(const file of files){const result=await inspector.inspect(file,rows);if(result.status==='detected')recognized++;}});
const cached=await measure(async()=>{for(const file of files)await inspector.inspect(file,rows);});
inspector.dispose();
if(recognized!==count||workers!==1||background.maxMainThreadLagMs>=baseline.maxMainThreadLagMs*.5)throw new Error('Responsiveness or drawing recognition regression');
const result={count,fixture:fixture.name,baseline,background,cached,recognized,workerCount:workers};
fs.writeFileSync(new URL('image-perf-benchmark.json',import.meta.url),JSON.stringify(result,null,2));
process.stdout.write(JSON.stringify(result));
