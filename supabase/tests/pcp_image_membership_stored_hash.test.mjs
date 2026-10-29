import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

const root=new URL('../',import.meta.url),read=path=>readFile(new URL(path,root),'utf8');
const name=(await readdir(new URL('migrations/',root))).find(n=>n.endsWith('_pcp_image_membership_stored_hash.sql'));
const migration=await read(`migrations/${name}`),rollback=await read(`rollbacks/${name}`);
const db=new PGlite(),id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks=0;
const equal=(a,b,label)=>{assert.deepEqual(a,b,label);checks++;};
const one=async(sql,args=[]) => (await db.query(sql,args)).rows[0];
const expression="upper(btrim(regexp_replace(replace(coalesce(raw_cells->>23,normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/','')))";
const scope=async(role,actor,sector)=>{await db.exec('RESET ROLE');await db.query("SELECT set_config('request.test_role',$1,false),set_config('request.test_actor',$2,false),set_config('request.test_sector',$3,false)",[role||'',actor?id(actor):'',sector?id(sector):'']);if(role)await db.exec(`SET ROLE ${role}`);};
const metadata=()=>one(`SELECT
 (SELECT oid::text FROM pg_class WHERE oid='public.pcp_import_rows'::regclass)table_oid,
 (SELECT relacl::text FROM pg_class WHERE oid='public.pcp_import_rows'::regclass)table_acl,
 (SELECT jsonb_build_object('oid',oid::text,'owner',pg_get_userbyid(relowner),'acl',relacl::text,'options',reloptions) FROM pg_class WHERE oid='sector_workspace.pcp_import_rows'::regclass)view_metadata,
 (SELECT jsonb_build_object('oid',oid::text,'permissive',polpermissive,'roles',polroles,'cmd',polcmd) FROM pg_policy WHERE polrelid='public.pcp_piece_images'::regclass AND polname='pcp_images_insert')policy_metadata,
 (SELECT jsonb_build_object('oid',oid::text,'owner',pg_get_userbyid(proowner),'acl',proacl::text,'config',proconfig,'definer',prosecdef) FROM pg_proc WHERE oid='public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure)rpc_metadata`);
const facts=()=>one("SELECT md5(jsonb_agg(to_jsonb(r)-'image_file_key_hash' ORDER BY id)::text) hash FROM public.pcp_import_rows r");
const explain=async(table,predicate)=>{
 const result=await one(`EXPLAIN(ANALYZE,BUFFERS,FORMAT JSON)SELECT id FROM ${table} WHERE batch_id='${id(201)}' AND ${predicate}`);
 const plan=result['QUERY PLAN'][0],nodes=[];
 const visit=n=>{nodes.push({node:n['Node Type'],index:n['Index Name'],condition:n['Index Cond'],filtered:n['Rows Removed by Filter']||0,rows:n['Actual Rows']});n.Plans?.forEach(visit);};visit(plan.Plan);
 return {ms:plan['Execution Time'],hits:plan.Plan['Shared Hit Blocks'],nodes};
};
const rawCells=reference=>{const raw=Array(24).fill('');raw[5]='2600';raw[6]='120';raw[23]=reference;return raw;};
const keys=[];
const refs=[
 ['folder/normal.bmp',null],['C:\\folder\\image.bmp',null],['  folder/space.bmp  ',null],['folder/ação-ß-漢字.bmp',null],
 ['folder/quote\"name.bmp',null],['folder/a\'b.bmp',null],['folder/./a.bmp',null],['folder//a.bmp',null],
 ['', 'fallback-ignored.bmp'],[null,'folder/fallback.bmp'],[null,null],['same.bmp','ignored.bmp'],['folder/','other.bmp'],
 ['x'.repeat(12000)+'.BMP',null],['EDGE-001.BMP',null],['IMAGE-001.BMP',null],
 ['y'.repeat(512)+'.BMP',null],
];
const scenarios=[['admin A','authenticated',1,101,201,1],['manager allowed','authenticated',2,101,201,1],['manager foreign','authenticated',2,102,202,1],
 ['manage permission','authenticated',3,101,201,3],['viewer no manage','authenticated',4,101,201,4],['inactive admin','authenticated',5,101,201,5],
 ['no permission','authenticated',6,101,201,6],['wrong owner','authenticated',1,101,201,2],['wrong sector batch','authenticated',1,101,202,1],
 ['deleted batch','authenticated',1,101,299,1],['inactive sector','authenticated',1,103,203,1],['no sector','authenticated',1,null,201,1],
 ['unknown actor','authenticated',99,101,201,99],['anonymous','anon',null,101,201,null]];
const insertCheck=async([,role,actor,sector,batch,uploadedBy],key='IMAGE-001.BMP',analysis={status:'pending'})=>{
 await scope(null,null,null);await db.exec('BEGIN');
 try{
  const path=`${id(batch)}/fixture/${id(uploadedBy||1)}/${key}`;
  await db.query('INSERT INTO storage.objects(bucket_id,name,owner_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',['pcp-piece-images',path,id(uploadedBy||1)]);
  await scope(role,actor,sector);
  await db.query('INSERT INTO public.pcp_piece_images(batch_id,file_key,storage_path,uploaded_by,diagram_analysis) VALUES($1,$2,$3,$4,$5)',[id(batch),key,path,uploadedBy?id(uploadedBy):null,analysis]);
  return 'accepted';
 }catch(error){return error.code||error.message;}finally{await db.exec('ROLLBACK');await scope(null,null,null);}
};
const rpcCheck=async([,role,actor,sector,batch])=>{
 await scope(null,null,null);await db.exec('BEGIN');
 try{await scope(role,actor,sector);const result=await one('SELECT public.set_pcp_image_edges($1,$2,$3,$4)result',[id(batch===201?501:batch===202?502:599),['top','left'],0,'reviewed']);const {updated_at,...analysis}=result.result;return analysis;}
 catch(error){return {error:error.code||error.message};}finally{await db.exec('ROLLBACK');await scope(null,null,null);}
};
try{
 await db.exec(await read('tests/fixtures/pcp_image_membership_schema.sql'));
 await db.exec(await read('tests/fixtures/pcp_image_membership_before.sql'));
 for(const [n,active,role,manage,view,sectors]of [[1,true,'admin',true,true,[101]],[2,true,'manager',false,true,[101]],[3,true,'operator',true,true,[101]],[4,true,'operator',false,true,[101]],[5,false,'admin',true,true,[101]],[6,true,'operator',false,false,[101]]])await db.query('INSERT INTO public.profiles VALUES($1,$2,$3,$4,$5,$6)',[id(n),active,role,manage,view,sectors.map(id)]);
 for(const n of [101,102,103])await db.query('INSERT INTO public.sectors VALUES($1,$2)',[id(n),n!==103]);
 for(const [batch,sector]of[[201,101],[202,102],[203,103]])await db.query('INSERT INTO public.promob_import_batches VALUES($1,$2)',[id(batch),id(sector)]);
 for(let n=0;n<refs.length;n++){
  const [raw,fallback]=refs[n],payload={raw_cells:rawCells(fallback)};
  await db.query('INSERT INTO public.pcp_import_rows(id,batch_id,row_number,raw_cells,normalized_payload,barcode_normalized)VALUES($1,$2,$3,$4,$5,$6)',[id(1000+n),id(201),n+1,rawCells(raw),payload,`CODE-${n}`]);
  keys.push((await one(`SELECT ${expression} AS key FROM public.pcp_import_rows WHERE id=$1`,[id(1000+n)])).key);
 }
 await db.query('INSERT INTO public.pcp_import_rows SELECT $1,$2,1,$3,$4,$5,$5,$6,$7,2,$8,now()',[id(2000),id(202),rawCells('EDGE-001.BMP'),{},'CODE-B','valid',[],'fixture']);
 // 3,061-row sector A benchmark, plus another sector; all identities synthetic.
 await db.query(`INSERT INTO public.pcp_import_rows(id,batch_id,row_number,raw_cells,normalized_payload,barcode_normalized)
 SELECT ('20000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,$1,n+100,jsonb_build_array('','','','','','2600','120','','','','','','','','','','','','','','','','',('F'||n||'.BMP')),'{}','BENCH-'||n FROM generate_series(1,$2::integer)n`,[id(201),3061-refs.length]);
 for(const [image,batch]of[[501,201],[502,202]])await db.query('INSERT INTO public.pcp_piece_images VALUES($1,$2,$3,$4,$5,$6)',[id(image),id(batch),'EDGE-001.BMP',`${id(batch)}/existing.bmp`,id(1),{status:'pending'}]);
 for(const [batch,barcode,item]of[[201,'CODE-14',701],[202,'CODE-B',702]]){await db.query('INSERT INTO public.production_lot_items VALUES($1,0)',[id(item)]);await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4)',[id(item+100),id(batch),barcode,id(item)]);}
 const beforeMetadata=await metadata(),beforeFacts=await facts();
 equal((await one("SELECT md5(pg_get_functiondef('public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure))hash")).hash,'d86339b2f54d61c909112d3aa7d50387','real production RPC fixture hash');
 const baseline=new Map();for(const scenario of scenarios)baseline.set(scenario[0],{insert:await insertCheck(scenario),rpc:await rpcCheck(scenario)});
 const fileBaseline=[];for(const key of keys)fileBaseline.push(await insertCheck(scenarios[0],key));
 await scope('authenticated',1,101);const oldRls=await explain('public.pcp_import_rows',`${expression}='IMAGE-001.BMP'`);await scope(null,1,101);const oldBarrier=await explain('sector_workspace.pcp_import_rows',`${expression}='IMAGE-001.BMP'`);
 await scope(null,null,null);await db.exec('BEGIN;'+migration+'COMMIT;');
 equal(await metadata(),beforeMetadata,'table/view/policy/RPC OIDs, owner, ACLs and view options preserved');equal(await facts(),beforeFacts,'no source row data changed');
 const newKeys=await one(`SELECT count(*)::int rows,count(*)FILTER(WHERE image_file_key_hash IS DISTINCT FROM md5(${expression}))::int differences,max(length(image_file_key_hash))hash_chars FROM public.pcp_import_rows`);
 equal(newKeys,{rows:3062,differences:0,hash_chars:32},'exact expression on every synthetic row, including 12KB key');
 await db.exec('BEGIN');
 const longFuture=Array.from({length:400},(_,n)=>createHash('sha256').update(String(n)).digest('hex')).join('').slice(0,12000)+'.BMP';
 await db.query('INSERT INTO public.pcp_import_rows(id,batch_id,row_number,raw_cells)VALUES($1,$2,$3,$4)',[id(99000),id(201),99000,rawCells(longFuture)]);
 equal((await one('SELECT length(image_file_key_hash)size FROM public.pcp_import_rows WHERE id=$1',[id(99000)])).size,32,'future high-entropy 12KB filename remains insertable after hash index');
 await db.exec('ROLLBACK');
 for(const scenario of scenarios)equal({insert:await insertCheck(scenario),rpc:await rpcCheck(scenario)},baseline.get(scenario[0]),`${scenario[0]} exact authorized writes and RPC result`);
 for(let i=0;i<keys.length;i++)equal(await insertCheck(scenarios[0],keys[i]),fileBaseline[i],`filename variant ${i}: Unicode, Windows, quoting, fallback and long names`);
 equal(await insertCheck(scenarios[0],'IMAGE-001.BMP',{status:'reviewed'}),'42501','pending-analysis restrictive INSERT policy retained');
 await scope(null,null,null);await db.exec('BEGIN;'+migration+'COMMIT;');equal(await metadata(),beforeMetadata,'migration replay preserves metadata');
 // Both SQL clauses retain the byte-complete equality: hash never substitutes identity.
 assert.ok(migration.includes("and upper(btrim(regexp_replace(replace(coalesce(raw_cells->>23"));checks++;
 assert.ok(migration.includes("r.image_file_key_hash = md5(pcp_piece_images.file_key)"));checks++;
 await scope('authenticated',1,101);const newRls=await explain('public.pcp_import_rows',`image_file_key_hash=md5('IMAGE-001.BMP') AND ${expression}='IMAGE-001.BMP'`);
 await scope(null,1,101);const newBarrier=await explain('sector_workspace.pcp_import_rows',`image_file_key_hash=md5('IMAGE-001.BMP') AND ${expression}='IMAGE-001.BMP'`);
 for(const [label,plan]of[['RLS',newRls],['security barrier',newBarrier]]){assert.ok(plan.nodes.some(n=>n.index==='pcp_import_rows_image_file_key_hash_idx'&&n.condition?.includes('image_file_key_hash')),label+' hash index eligible');checks++;equal(plan.nodes.reduce((n,x)=>n+x.filtered,0),0,label+' no whole-batch rejection scan');}
 // Simulate the collision worst case by disabling only the hash prefilter:
 // full equality must still reject every different key in that candidate set.
 equal((await db.query(`SELECT id FROM sector_workspace.pcp_import_rows WHERE batch_id=$1 AND ${expression}='IMAGE-001.BMP'`,[id(201)])).rows.length,1,'exact residual rejects nonidentical keys even if every row is a hash candidate');
 await scope(null,null,null);await db.exec('BEGIN;');await db.query('UPDATE public.pcp_import_rows SET raw_cells=$1 WHERE id=$2',[rawCells('changed.bmp'),id(1015)]);equal((await one(`SELECT image_file_key_hash=md5(${expression})ok FROM public.pcp_import_rows WHERE id=$1`,[id(1015)])).ok,true,'source update regenerates the hash');await db.exec('ROLLBACK');
 await db.exec('BEGIN;'+rollback+'COMMIT;');equal(await metadata(),beforeMetadata,'rollback preserves all object identities and privileges');equal(await facts(),beforeFacts,'rollback leaves source facts unchanged');equal((await one("SELECT to_regclass('public.pcp_import_rows_image_file_key_hash_idx')index")).index,null,'rollback removes optimization index');
 for(const scenario of scenarios)equal(await insertCheck(scenario),baseline.get(scenario[0]).insert,scenario[0]+' rollback authorization');
 await db.exec('BEGIN;'+rollback+'COMMIT;');await db.exec('BEGIN;'+migration+'COMMIT;');equal(await metadata(),beforeMetadata,'reapply after additive rollback supported');
 await db.exec('BEGIN;ALTER VIEW sector_workspace.pcp_import_rows SET(security_barrier=false);');await assert.rejects(db.exec(migration),/PCP_IMAGE_KEY_VIEW_METADATA_DRIFT/);checks++;await db.exec('ROLLBACK');
 await db.exec('BEGIN;ALTER POLICY pcp_images_insert ON public.pcp_piece_images WITH CHECK(false);');await assert.rejects(db.exec(migration),/PCP_IMAGE_KEY_SOURCE_DRIFT/);checks++;await db.exec('ROLLBACK');
 console.log(JSON.stringify({checks,migration:name,oldRls,newRls,oldBarrier,newBarrier,indexBytes:(await one("SELECT pg_relation_size('public.pcp_import_rows_image_file_key_hash_idx')bytes")).bytes},null,2));
}catch(error){console.error(JSON.stringify({error:error.message,code:error.code,query:error.query?.slice(0,350)}));process.exitCode=1;}finally{await db.close();}
