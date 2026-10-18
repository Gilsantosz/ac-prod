import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPcpImportSession, PCP_IMPORT_CANCELLED } from '../src/lib/pcpImportSession.mjs';
// Exercise the actual production handler with mocked I/O, without browser/network dependencies.
const source=readFileSync(new URL('../src/components/promob/PcpImportTab.jsx',import.meta.url),'utf8');
const handler=source.slice(source.indexOf('  const handleImportCommitAll = async () => {'),source.indexOf('  const currentPreviewItem ='));
const compile=new Function('env',`const {session,fileItems,images,setFileItems,setImageProgress,setImportProgress,sectorRuntime,supabase,archiveOriginalFile,removeArchivedFile,savePcpImages,toast,PCP_IMPORT_CANCELLED,matchPcpImages}=env;\n${handler}\nreturn handleImportCommitAll;`);
function setup({count=120,hold=false,imageFailure=false,unmatched=0}={}) {
 const session=createPcpImportSession('actor','sector');
 session.set('files',[{name:'lote.csv'}]);
 session.set('fileItems',[{file:{name:'lote.csv',size:40},preview:{validRows:Array.from({length:count},(_,i)=>({barcode:String(i)})),general_lot_code:'15587',valid_lines:count,total_lines:count}}]);
 session.set('images',[{name:'piece.png'}]);
 let writes=0,generation=0;const calls=[],updates=[],releases=[],messages=[],imageCalls=[];
 const runtime={snapshot:()=>({generation,context:{id:'sector',accountId:'actor'}}),beginLocalWrite:()=>{writes++;let done=false;return {finish:()=>{if(!done){writes--;done=true}}}}};
 const supabase={auth:{getUser:async()=>({data:{user:{id:'actor'}}})},
 rpc:async(name,payload)=>{calls.push({name,payload});if(name==='create_pcp_import_batch')return {data:{id:'batch'}};if(hold)await new Promise(resolve=>releases.push(resolve));return {data:{pieces_created:payload.p_rows.length}}},
 from:()=>({update:payload=>{updates.push(payload);return {eq:()=>({then:resolve=>Promise.resolve({error:null}).then(resolve),select:()=>({maybeSingle:async()=>({data:{id:'batch',raw_xml_storage_path:'archive'}})})})}}})};
 const env={session,sectorRuntime:runtime,supabase,PCP_IMPORT_CANCELLED,
 archiveOriginalFile:async()=>({storagePath:'archive',retentionUntil:'2030-01-01'}),removeArchivedFile:async()=>{},
 savePcpImages:async(batch,rows,images,onProgress,control)=>{imageCalls.push(batch);onProgress({phase:'uploading',completed:1,total:2,saved:1});control.check();if(imageFailure)throw new Error('images unavailable');onProgress({phase:'completed',completed:2,total:2,saved:2});return {saved:2,unchanged:0,failures:[],conflicts:0}},
 setFileItems:value=>session.set('fileItems',value),setImageProgress:value=>session.set('imageProgress',value),setImportProgress:value=>session.set('importProgress',value),
 toast:Object.fromEntries(['success','warning','error'].map(type=>[type,text=>messages.push({type,text})])),matchPcpImages:()=>({unmatched:Array(unmatched).fill({}),conflicts:[]})};
 return {session,calls,updates,releases,messages,imageCalls,changeScope:()=>generation++,writes:()=>writes,
 start:()=>compile({...env,fileItems:session.getSnapshot().fileItems,images:session.getSnapshot().images})()};
}
const until=async predicate=>{for(let i=0;i<50;i++){if(predicate())return;await new Promise(resolve=>setImmediate(resolve));}throw new Error('condition not reached')};
test('the same import keeps running across subscriptions and rejects a second start',async()=>{
 const f=setup({hold:true});const unsubscribe=f.session.subscribe(()=>{});const pending=f.start();
 await until(()=>f.releases.length===1);unsubscribe();await f.start();
 assert.equal(f.calls.filter(c=>c.name==='create_pcp_import_batch').length,1);
 for(let i=0;i<3;i++){await until(()=>f.releases.length>i);f.releases[i]();}
 await pending;
 assert.equal(f.session.getSnapshot().outcome,'completed');assert.equal(f.session.getSnapshot().importProgress.processed,120);
 assert.equal(f.session.getSnapshot().imageProgress.completed,2);assert.equal(f.writes(),0);
});
test('manual cancellation after first chunk preserves batch id and 50 confirmed rows',async()=>{
 const f=setup({hold:true});const pending=f.start();await until(()=>f.releases.length===1);
 f.session.requestCancel();f.releases[0]();await pending;
 assert.equal(f.calls.filter(c=>c.name==='commit_pcp_import').length,1);
 assert.equal(f.session.getSnapshot().importProgress.processed,50);assert.equal(f.session.getSnapshot().outcome,'cancelled');
 assert.equal(f.session.getSnapshot().fileItems[0].preview.import_batch_id,'batch');
 assert.equal(f.updates.some(u=>u.status==='error'),false);assert.equal(f.imageCalls.length,0);assert.equal(f.writes(),0);
});
test('a cancelled job resumes using the same batch instead of creating another',async()=>{
 const f=setup({hold:true});let pending=f.start();await until(()=>f.releases.length===1);f.session.requestCancel();f.releases[0]();await pending;
 pending=f.start();for(let i=1;i<4;i++){await until(()=>f.releases.length>i);f.releases[i]();}await pending;
 assert.equal(f.calls.filter(c=>c.name==='create_pcp_import_batch').length,1);
 assert.ok(f.calls.filter(c=>c.name==='commit_pcp_import').every(c=>c.payload.p_batch_id==='batch'));
 assert.equal(f.session.getSnapshot().outcome,'completed');
});
test('image failure never rolls back a committed production batch or announces total success',async()=>{
 const f=setup({count:1,imageFailure:true});await f.start();
 assert.equal(f.session.getSnapshot().fileItems[0].preview.committed,true);assert.equal(f.session.getSnapshot().outcome,'partial');
 assert.equal(f.updates.some(u=>u.status==='error'),false);assert.equal(f.messages.some(m=>m.type==='success'),false);
 assert.equal(f.session.getSnapshot().imageProgress.phase,'error');assert.equal(f.writes(),0);
});
test('unmatched selected images are reported as pending rather than total success',async()=>{
 const f=setup({count:1,unmatched:2});await f.start();
 assert.equal(f.session.getSnapshot().outcome,'partial');assert.equal(f.messages.some(m=>m.type==='success'),false);
});
test('scope change pauses before the next chunk and does not write a batch error under another scope',async()=>{
 const f=setup({hold:true});const pending=f.start();await until(()=>f.releases.length===1);f.changeScope();f.releases[0]();await pending;
 assert.equal(f.session.getSnapshot().outcome,'paused');assert.equal(f.calls.filter(c=>c.name==='commit_pcp_import').length,1);
 assert.equal(f.updates.some(u=>u.status==='error'),false);assert.equal(f.writes(),0);
});
test('work snapshots do not mutate the previously rendered file previews',async()=>{
 const f=setup({count:1});const before=f.session.getSnapshot();await f.start();
 assert.equal(before.fileItems[0].preview.committed,undefined);assert.equal(f.session.getSnapshot().fileItems[0].preview.committed,true);
});
