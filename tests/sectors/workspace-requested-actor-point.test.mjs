import assert from 'node:assert/strict';import fs from 'node:fs/promises';
// Test-only engine; CI pins it outside application dependencies.
const engine=process.env.PGLITE_MODULE || '/tmp/sector-test-engine/node_modules/@electric-sql/pglite/dist/index.js';
const {PGlite}=await import(engine);const db=new PGlite();
const read=p=>fs.readFile(new URL(p,import.meta.url),'utf8');
const before=await read('workspace-requested-before.sql');const candidate=await read('workspace-requested-actor-candidate.sql');
const A='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',B='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',C='cccccccc-cccc-cccc-cccc-cccccccccccc',D='dddddddd-dddd-dddd-dddd-dddddddddddd',E='eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee';
const uid=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
let checks=0,comparisons=0;const eq=(a,b)=>{assert.deepEqual(a,b);checks++;};
async function context(actor,role,sqlRole,header){await db.exec('RESET ROLE');await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)",[actor||'',role||'',header||'']);if(sqlRole)await db.exec('SET ROLE '+sqlRole);}
const body=async()=>(await db.query("SELECT pg_get_functiondef('private.ws_requested_sector()'::regprocedure) value")).rows[0].value;
const metadata=async()=>(await db.query("SELECT proowner,proacl,proconfig,prosecdef,provolatile FROM pg_proc WHERE oid='private.ws_requested_sector()'::regprocedure")).rows;
async function outcome(){try{return (await db.query('SELECT private.ws_requested_sector() value')).rows;}catch(e){return {error:e.code,message:e.message};}}
try{
await db.exec(`CREATE ROLE authenticated;CREATE ROLE service_role BYPASSRLS;CREATE ROLE anon;CREATE SCHEMA auth;CREATE SCHEMA private;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.role',true),'')$$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean);
CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
CREATE TABLE public.sector_profiles(profile_id uuid,sector_id uuid,PRIMARY KEY(profile_id,sector_id));
INSERT INTO public.sectors VALUES('${A}',true),('${B}',true),('${C}',false),('${D}',NULL);
INSERT INTO public.profiles VALUES('${uid(1)}','admin',true),('${uid(2)}','operator',true),('${uid(3)}','manager',true),('${uid(4)}','admin',false),('${uid(5)}','admin',NULL),('${uid(6)}',NULL,true),('${uid(7)}','operator',false),('${uid(8)}','operator',NULL),('${uid(9)}','operator',true);
INSERT INTO public.sector_profiles VALUES('${uid(2)}','${A}'),('${uid(2)}','${C}'),('${uid(2)}','${D}'),('${uid(3)}','${A}'),('${uid(3)}','${B}'),('${uid(6)}','${B}'),('${uid(7)}','${A}'),('${uid(8)}','${B}'),('${uid(99)}','${A}');
GRANT USAGE ON SCHEMA auth,private TO authenticated,service_role,anon;GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA auth TO authenticated,service_role,anon;`);
await db.exec(await read('sector-can-read-admin-baseline.sql'));
await db.exec(await read('sector-can-read-actor-point-candidate.sql'));await db.exec('REVOKE ALL ON FUNCTION private.sector_can_read(uuid) FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION private.sector_can_read(uuid) TO authenticated,service_role');await db.exec(before);
await db.exec('REVOKE ALL ON FUNCTION private.ws_requested_sector() FROM PUBLIC,anon;GRANT EXECUTE ON FUNCTION private.ws_requested_sector() TO authenticated,service_role');
eq((await db.query("SELECT md5(pg_get_functiondef(p.oid)) hash,p.proacl::text acl FROM pg_proc p WHERE p.oid='private.sector_can_read(uuid)'::regprocedure")).rows,[{hash:'baddc672517c00eacdc9c56a76ba7582',acl:'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'}]);
const canReadDefinition=(await db.query("SELECT pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure) body")).rows[0].body;
const originalMetadata=await metadata();const originalBody=await body();await db.exec(candidate);eq(await metadata(),originalMetadata);const optimizedBody=await body();
const headers=['','{}','null','5','[1]',JSON.stringify({'x-client-info':'supabase-js/2'}),JSON.stringify({'x-client-info':true}),... [A,B,C,D,E,A.toUpperCase()].map(id=>JSON.stringify({'x-client-info':'acprod-workspace/1/'+id})),JSON.stringify({'x-client-info':'acprod-workspace/1/not-a-uuid'}),JSON.stringify({'x-client-info':'acprod-workspace/2/'+A}),'{broken'];
const contexts=[];for(const actor of [null,...Array.from({length:9},(_,i)=>uid(i+1)),uid(99),'not-a-uuid'])for(const role of ['authenticated','service_role',null])for(const sqlRole of ['authenticated','service_role',null])contexts.push([actor,role,sqlRole]);contexts.push([uid(2),'authenticated','anon']);
const results=[];for(const definition of [before,candidate]){await db.exec('RESET ROLE');await db.exec(definition);const rows=[];for(const c of contexts)for(const h of headers){await context(...c,h);rows.push({context:c,header:h,result:await outcome()});}results.push(rows);}
eq(results[1],results[0]);comparisons=results[1].length;
for(const r of results[1]){if(r.context[2]==='anon')eq(r.result.error,'42501');else if(['','{}','null','5','[1]',headers[5],headers[6]].includes(r.header))eq(r.result,[{value:null}]);else if(r.header==='{broken')eq(r.result.error,'22P02');else if(r.header===headers[13]||r.header===headers[14])eq(r.result,{error:'42501',message:'WORKSPACE_INVALID_CONTEXT'});}
// Revocation between commands must remain visible; no actor/grant state is cached.
await context(null,null,null,'{}');await db.exec(candidate);await context(uid(2),'authenticated','authenticated',headers[7]);eq(await outcome(),[{value:A}]);
await context(null,null,null,'{}');await db.exec(`UPDATE public.profiles SET active=false WHERE id='${uid(2)}'`);await context(uid(2),'authenticated','authenticated',headers[7]);eq(await outcome(),{error:'42501',message:'WORKSPACE_ACCESS_DENIED'});
await context(null,null,null,'{}');await db.exec(`UPDATE public.profiles SET active=true WHERE id='${uid(2)}';DELETE FROM public.sector_profiles WHERE profile_id='${uid(2)}'`);await context(uid(2),'authenticated','authenticated',headers[7]);eq(await outcome(),{error:'42501',message:'WORKSPACE_ACCESS_DENIED'});
await context(null,null,null,'{}');await db.exec(`INSERT INTO public.sector_profiles VALUES('${uid(2)}','${A}');UPDATE public.sectors SET active=false WHERE id='${A}'`);await context(uid(2),'service_role','service_role',headers[7]);eq(await outcome(),{error:'42501',message:'WORKSPACE_ACCESS_DENIED'});
await context(null,null,null,'{}');
// Changed dependencies must retain the original behavior, including denial.
for(const replacement of ["CREATE OR REPLACE FUNCTION private.sector_can_read(p_sector_id uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT false$$",canReadDefinition.replace('STABLE SECURITY DEFINER','VOLATILE SECURITY DEFINER')]){
 await context(null,null,null,'{}');await db.exec(replacement);const pair=[];for(const definition of [before,candidate]){await context(null,null,null,'{}');await db.exec(definition);await context(uid(1),'authenticated','authenticated',headers[8]);pair.push(await outcome());}eq(pair[0],pair[1]);
}
await context(null,null,null,'{}');await db.exec(canReadDefinition);eq(await metadata(),originalMetadata);await db.exec(before);eq(await body(),originalBody);eq(await metadata(),originalMetadata);
await db.exec(optimizedBody);
console.log(JSON.stringify({passed:true,checks,comparisons,oneProfilePointRead:true,headerlessEvaluationPreserved:true,metadataPreserved:true,revocationAcrossCommands:true,noGucOrSessionCache:true}));
}catch(e){console.error(JSON.stringify({passed:false,checks,comparisons,message:e.message,code:e.code,where:e.where,query:e.query?.slice(-350),stack:e.stack}));process.exitCode=1;}
finally{await db.close();}
