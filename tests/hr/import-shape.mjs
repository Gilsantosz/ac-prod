import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Explicit local-only invocation. Private source contents never enter Git/logs;
// person/employer IDs and names are replaced in memory before any SQL call.
if(!process.env.HR_TEST_IMPORT_FIXTURE)throw new Error('Set HR_TEST_IMPORT_FIXTURE to the reviewed local normalized batch');
const artifact=JSON.parse(await readFile(process.env.HR_TEST_IMPORT_FIXTURE,'utf8'));
if(!Array.isArray(artifact.rows))throw new Error('The local reviewed artifact requires rows');
globalThis.__HR_AFTER_DATABASE_TESTS=async(db,{uid,lsm,rh})=>{
 const scalar=async(sql,args=[])=>Object.values((await db.query(sql,args)).rows[0])[0];
 await db.exec('RESET ROLE');await db.query('UPDATE public.profiles SET active=true WHERE id=$1',[rh]);
 await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",[rh,JSON.stringify({'x-client-info':`acprod-workspace/1/${lsm}`})]);await db.exec('SET ROLE authenticated');
 const command=(entity,payload,operation='save',rid=uid(999000))=>scalar('SELECT public.hr_command_v1($1,$2,$3,$4,0)',[rid,entity,operation,JSON.stringify(payload)]);
 const employer=(await command('employer',{name:'Synthetic reviewed import employer'})).record;
 let identity=0;const ids=new Map(),sourceKeys=new Map(artifact.rows.map((row,index)=>[row.source_key,`shape-source-${index+1}`]));
 const anonymizeId=value=>{if(!ids.has(value))ids.set(value,uid(990000+ids.size));return ids.get(value);};
 const rows=artifact.rows.map(row=>{
  const payload={...row.payload};
  if(row.entity==='employee'){identity++;payload.name=`Synthetic shape person ${identity}`;payload.corporate_id=`SHAPE-${identity}`;}
  if('employer_id'in payload)payload.employer_id=employer.id;
  for(const field of ['id','employee_id','employment_id','period_id','operator_id','profile_id'])if(payload[field])payload[field]=anonymizeId(payload[field]);
  const anonymous={...row,payload,source_key:sourceKeys.get(row.source_key)};
  for(const field of ['employee_source_key','employment_source_key','period_source_key'])if(anonymous[field])anonymous[field]=sourceKeys.get(anonymous[field])||'unresolved-shape-dependency';
  return anonymous;
 });
 const input={file_hash:artifact.file_hash,source:'synthetic://reviewed-normalized-shape',importer_version:artifact.importer_version||'leoflow-hr-v1',employer_id:employer.id,mapping:{mode:'local anonymized shape',fields:Object.keys(artifact.mapping||{})},rows};
 const result=await command('import_batch',input,'apply',uid(999001));
 const codes=result.rows.reduce((counts,row)=>{if(row.error_code)counts[row.error_code]=(counts[row.error_code]||0)+1;return counts;},{});
 const replay=await command('import_batch',input,'apply',uid(999001));assert.deepEqual(replay,result);
 const newRequestReplay=await command('import_batch',input,'apply',uid(999002));assert.equal(newRequestReplay.record.id,result.record.id);assert.equal(newRequestReplay.replayed,true);
 const entities=rows.reduce((counts,row)=>{counts[row.entity]=(counts[row.entity]||0)+1;return counts;},{});
 console.log(JSON.stringify({check:'HR_ANONYMIZED_IMPORT_SHAPE',rows:rows.length,entities,counts:result.counts,error_codes:codes,exact_request_replay:true,file_replay:true}));
 if(result.counts.rejected || result.counts.pending)throw new Error('Reviewed import shape needs correction; only counts and codes were reported');
};
await import('./database.mjs');
delete globalThis.__HR_AFTER_DATABASE_TESTS;
