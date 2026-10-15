import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
// Test-only PostgreSQL engine; CI pins it outside application dependencies.
const engine = process.env.PGLITE_MODULE || '/tmp/sector-test-engine/node_modules/@electric-sql/pglite/dist/index.js';
const {PGlite}=await import(engine);
const db=new PGlite();
const baseline=await fs.readFile(new URL('./sector-can-read-actor-point-baseline.sql',import.meta.url),'utf8');
const candidate=await fs.readFile(new URL('./sector-can-read-actor-point-candidate.sql',import.meta.url),'utf8');
const helpers=[{name:'sector_is_admin',definition:await fs.readFile(new URL('./sector-can-read-admin-baseline.sql',import.meta.url),'utf8')}];
let checks=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',C='cccccccc-cccc-cccc-cccc-cccccccccccc',D='dddddddd-dddd-dddd-dddd-dddddddddddd';
const uid=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
async function context(who,sqlRole,claimRole,header){await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[who||'',claimRole||'',header||'{}']);if(sqlRole)await db.exec('SET ROLE '+sqlRole);}
const metadata=async()=>(await db.query("SELECT proowner,proacl,proconfig,prosecdef,provolatile FROM pg_proc WHERE oid='private.sector_can_read(uuid)'::regprocedure")).rows;
try{
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE ROLE anon;CREATE SCHEMA auth;CREATE SCHEMA private;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean);
 CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
 CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid,PRIMARY KEY(profile_id,sector_id));
 INSERT INTO public.sectors VALUES('${A}',true),('${B}',true),('${C}',false),('${D}',NULL);
 INSERT INTO public.profiles VALUES('${uid(1)}','admin',true),('${uid(2)}','operator',true),('${uid(3)}','manager',true),('${uid(4)}','admin',false),('${uid(5)}','admin',NULL),('${uid(6)}',NULL,true),('${uid(7)}','operator',false),('${uid(8)}','operator',NULL),('${uid(9)}','operator',true);
 INSERT INTO public.sector_profiles VALUES('${uid(2)}','${A}'),('${uid(2)}','${C}'),('${uid(2)}','${D}'),('${uid(3)}','${A}'),('${uid(3)}','${B}'),('${uid(6)}','${B}'),('${uid(7)}','${A}'),('${uid(8)}','${B}'),('${uid(99)}','${A}');
 GRANT USAGE ON SCHEMA public,private,auth TO authenticated,service_role,anon;
 GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated,service_role,anon;`);
 await db.exec(helpers.find(f=>f.name==='sector_is_admin').definition);
 await db.exec(baseline);
 await db.exec('REVOKE ALL ON FUNCTION private.sector_can_read(uuid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION private.sector_can_read(uuid) TO authenticated,service_role');
 const before=await metadata();
 const fnBody=async()=>(await db.query("SELECT pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure) body")).rows[0].body;
 const originalBody=await fnBody();
 const migration=await fs.readFile(new URL('../../supabase/migrations/20261014192741_workspace_sector_actor_point.sql',import.meta.url),'utf8');
 const rollback=await fs.readFile(new URL('../../supabase/rollbacks/20261014192741_workspace_sector_actor_point.sql',import.meta.url),'utf8');
 await db.exec(migration);eq(await metadata(),before);eq((await fnBody()).trim(),candidate.trim());
 const optimizedBody=await fnBody();await db.exec(migration);eq(await fnBody(),optimizedBody);
 const reject=async(sql,message)=>{let e;try{await db.exec(sql);}catch(error){e=error;}assert.ok(e);eq(e.message,message);};
 await db.exec('GRANT EXECUTE ON FUNCTION private.sector_can_read(uuid) TO anon');
 await reject(migration,'WORKSPACE_SECTOR_ACTOR_POINT_METADATA_CHANGED');await reject(rollback,'WORKSPACE_SECTOR_ACTOR_POINT_ROLLBACK_DRIFT');
 await db.exec('REVOKE EXECUTE ON FUNCTION private.sector_can_read(uuid) FROM anon');
 const adminBody=helpers.find(f=>f.name==='sector_is_admin').definition;
 await db.exec(adminBody.replace('AS $function$','AS $function$-- Source drift\n'));
 await reject(migration,'WORKSPACE_SECTOR_ACTOR_POINT_ADMIN_SOURCE_CHANGED');await db.exec(adminBody);
 await db.exec(optimizedBody.replace('WITH actor','-- Body drift\n  WITH actor'));
 await reject(migration,'WORKSPACE_SECTOR_ACTOR_POINT_BASELINE_CHANGED');await reject(rollback,'WORKSPACE_SECTOR_ACTOR_POINT_ROLLBACK_DRIFT');
 await db.exec(optimizedBody);await db.exec(rollback);eq(await fnBody(),originalBody);eq(await metadata(),before);
 await db.exec(migration);

 const contexts=[];
 for(const who of [null,...Array.from({length:9},(_,n)=>uid(n+1)),uid(99)])for(const role of ['authenticated','service_role',null])contexts.push([who,role,role,'{}']);
 contexts.push([uid(2),'authenticated','service_role',JSON.stringify({'x-client-info':'acprod-workspace/1/'+B})],[uid(3),null,'authenticated',JSON.stringify({'x-client-info':'invalid'})],[uid(2),'authenticated','authenticated',JSON.stringify({'x-client-info':'acprod-workspace/1/'+B})],[uid(2),'anon','authenticated','{}'],['not-a-uuid','authenticated','authenticated','{}']);
 const sectors=[null,A,B,C,D,'eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee'];
 const results=[];
 for(const body of [baseline,candidate]){
  await db.exec('RESET ROLE');await db.exec(body);const values=[];
  for(const c of contexts){await context(...c);for(const sector of sectors){let value;try{value=(await db.query('SELECT private.sector_can_read($1::uuid) value',[sector])).rows[0].value;}catch(e){value={code:e.code,message:e.message};}values.push({context:c,sector,value});}}
  results.push(values);
 }
 eq(results[0],results[1]);
 for(const r of results[1]){
  const who=r.context[0],sqlRole=r.context[1];
  if(sqlRole==='anon')eq(r.value.code,'42501');
  else if(who==='not-a-uuid')eq(r.value.code,'22P02');
  else if(who===uid(1))eq(r.value,true);
  else if([null,uid(4),uid(5),uid(7),uid(8),uid(9),uid(99)].includes(who))eq(r.value,false);
 }
 await context(null,null,null,'{}');
 await db.exec(`UPDATE public.profiles SET active=false WHERE id='${uid(2)}'`);
 const revoked=[];for(const body of [baseline,candidate]){await db.exec('RESET ROLE');await db.exec(body);await context(uid(2),'authenticated','authenticated','{}');revoked.push((await db.query('SELECT private.sector_can_read($1::uuid) value',[A])).rows);}
 eq(revoked[0],revoked[1]);eq(revoked[1],[{value:false}]);
 await context(null,null,null,'{}');await db.exec(`UPDATE public.profiles SET active=true WHERE id='${uid(2)}';DELETE FROM public.sector_profiles WHERE profile_id='${uid(2)}'`);
 const noGrant=[];for(const body of [baseline,candidate]){await db.exec('RESET ROLE');await db.exec(body);await context(uid(2),'authenticated','authenticated','{}');noGrant.push((await db.query('SELECT private.sector_can_read($1::uuid) value',[A])).rows);}
 eq(noGrant[0],noGrant[1]);eq(noGrant[1],[{value:false}]);
 await context(null,null,null,'{}');await db.exec(optimizedBody);await db.exec(rollback);eq(await fnBody(),originalBody);eq(await metadata(),before);
 console.log(JSON.stringify({passed:true,checks,comparisons:contexts.length*sectors.length,activeNullRoleAdminGrantAndInactiveSectorEquivalent:true,uidRoleHeaderAndSqlRoleEquivalent:true,revocationUncachedAcrossStatements:true,metadataPreserved:true,structuralChange:'one materialized profile point read; no nested sector_is_admin call'}));
}catch(error){console.error(JSON.stringify({passed:false,checks,message:error.message,code:error.code,query:error.query?.slice(-350),stack:error.stack}));process.exitCode=1;}
finally{await db.close();}
