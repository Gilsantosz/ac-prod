import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const source = readFileSync(new URL('../src/lib/pcpImageService.js', import.meta.url), 'utf8')
  .replace(/^import .*;\n/gm, '').replace(/^export /gm, '');
const build = new Function('supabase', 'sectorRuntime', 'workspaceError', 'matchPcpImages', 'inspectImage', 'inspectDiagram', source + '\nreturn {savePcpImages};');
function fixture({count=4,existing=[],rejectFile=null,hold=false,empty=false,unauth=false}={}) {
  let writes=0, generation=0;
  const events=[], uploads=[], inserted=[], removed=[], releases=[];
  const files=Array.from({length:count},(_,i)=>({name:`piece-${i}.png`,size:100}));
  const state={cancelled:false};
  const runtime={snapshot:()=>({generation,context:{id:'sector',accountId:'actor'}}),beginLocalWrite:()=>{writes++;return {finish:()=>writes--}}};
  const api={from:()=>({select:()=>({eq:()=>({order:()=>({range:async()=>({data:existing})})})}),
    insert:row=>({select:()=>({single:async()=>{inserted.push(row);return {data:{...row,id:row.file_key,diagram_analysis:{status:'reviewed'}}}}})})}),
    auth:{getUser:async()=>({data:{user:unauth?null:{id:'actor'}}})},
    storage:{from:()=>({upload:async(path,file)=>{uploads.push(file.name);if(hold) await new Promise(resolve=>releases.push(resolve));return file.name===rejectFile?{error:new Error('upload failed')}:{error:null}},remove:async paths=>{removed.push(...paths);return {error:null}}})},rpc:async()=>({data:{}})};
  const {savePcpImages}=build(api,runtime,()=>Object.assign(new Error('sector changed'),{code:'SECTOR_CONTEXT_CHANGED'}),
    ()=>({matched:empty?[]:files.map(file=>({file,key:file.name,rows:[]})),unmatched:empty?files:[],conflicts:[]}),
    async file=>({contentType:'image/png',sha256:file.name}),async()=>({status:'unavailable'}));
  return {files,events,uploads,inserted,removed,releases,state,changeScope:()=>generation++,writes:()=>writes,
    run:(observer=event=>events.push(event))=>savePcpImages('batch',[],files,observer,{isCancelled:()=>state.cancelled,assertContext:()=>{}})};
}
const until=async predicate=>{for(let i=0;i<50;i++){if(predicate())return;await new Promise(resolve=>setImmediate(resolve));}throw new Error('condition not reached')};
test('separate image progress starts at zero and reaches confirmed total',async()=>{
 const f=fixture();const result=await f.run();
 assert.equal(f.events[0].completed,0);assert.equal(f.events[0].total,4);
 assert.equal(f.events.at(-1).completed,4);assert.equal(f.events.at(-1).phase,'completed');
 assert.equal(result.saved,4);assert.equal(f.writes(),0);
});
test('zero matched images report zero, not an invented completed upload',async()=>{
 const f=fixture({empty:true});const result=await f.run();
 assert.equal(result.unmatched,4);assert.equal(result.saved,0);assert.equal(f.events.at(-1).total,0);assert.equal(f.uploads.length,0);
});
test('failed images are counted separately from successful uploads',async()=>{
 const f=fixture({rejectFile:'piece-1.png'});const result=await f.run();
 assert.equal(result.saved,3);assert.equal(result.failures.length,1);assert.equal(f.events.at(-1).phase,'partial');
 assert.equal(f.events.at(-1).completed,4);assert.equal(f.events.at(-1).failed,1);
});
test('repeated image files reuse existing records without uploading or inserting duplicates',async()=>{
 const existing=[{id:'one',file_key:'piece-0.png',sha256:'piece-0.png',diagram_analysis:{status:'reviewed'}}];
 const f=fixture({count:1,existing});const result=await f.run();
 assert.equal(result.unchanged,1);assert.equal(result.saved,0);assert.equal(f.uploads.length,0);assert.equal(f.inserted.length,0);
});
test('manual cancellation drains three in-flight images and does not start the remaining queue',async()=>{
 const f=fixture({count:5,hold:true});const pending=f.run();
 await until(()=>f.uploads.length===3);f.state.cancelled=true;
 assert.equal(f.writes(),1);f.releases.forEach(resolve=>resolve());const result=await pending;
 assert.equal(result.saved,3);assert.equal(result.pending,2);assert.equal(result.cancelled,true);
 assert.equal(f.uploads.length,3);assert.equal(f.events.at(-1).phase,'cancelled');assert.equal(f.writes(),0);
});
test('sector changes never insert image metadata under a different context',async()=>{
 const f=fixture({count:5,hold:true});const pending=f.run();
 await until(()=>f.uploads.length===3);f.changeScope();f.releases.forEach(resolve=>resolve());
 await assert.rejects(pending,error=>error.code==='SECTOR_CONTEXT_CHANGED');
 assert.equal(f.uploads.length,3);assert.equal(f.inserted.length,0);assert.equal(f.removed.length,0);assert.equal(f.writes(),0);
});
test('navigation removes an observer without cancelling the upload work',async()=>{
 const f=fixture({count:4,hold:true});let subscribed=true;
 const pending=f.run(event=>{if(subscribed)f.events.push(event)});
 await until(()=>f.uploads.length===3);subscribed=false;f.releases.forEach(resolve=>resolve());
 await until(()=>f.uploads.length===4);subscribed=true;f.releases.forEach(resolve=>resolve());
 const result=await pending;assert.equal(result.saved,4);assert.equal(result.cancelled,false);assert.equal(f.events.at(-1).completed,4);
});
test('invalid authentication does not submit any image upload',async()=>{
 const f=fixture({unauth:true});await assert.rejects(f.run(),/Entre novamente/);assert.equal(f.uploads.length,0);assert.equal(f.writes(),0);
});
