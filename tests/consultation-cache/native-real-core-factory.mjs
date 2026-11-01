import {execFile} from 'node:child_process';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {promisify} from 'node:util';
import {FixturePostgresClient} from '../hr/postgres-client.mjs';
import {proofPath} from './proof-paths.mjs';
const execute=promisify(execFile);
export const clusters=[];

// Only a newly owned Unix-socket cluster, or the dedicated local CI service.
// The CI control connection can create/drop exactly hr_fixture, never FORCE.
export async function createNativeRealCore(){
 let connection,directory,control,db,started=false,closed=false;
 const ciConfigured=Boolean(process.env.HR_TEST_PGHOST);
 const state={engine:'native PostgreSQL17',network:ciConfigured?'dedicated local CI service':'Unix socket only, TCP disabled',started:false,stopped:false};
 if(ciConfigured){
  const host=process.env.HR_TEST_PGHOST,user=process.env.HR_TEST_PGUSER,database=process.env.HR_TEST_PGDATABASE;
  if(process.env.CI!=='true'||!['localhost','127.0.0.1','::1'].includes(host)||user!=='hr_test_owner'||database!=='hr_fixture')throw new Error('Only the dedicated local hr_fixture CI service is permitted');
  const port=String(process.env.HR_TEST_PGPORT||5432);if(!/^\d{1,5}$/.test(port))throw new Error('Invalid CI fixture port');
  connection={host,port,user,database,password:process.env.HR_TEST_PGPASSWORD};
  const env={...process.env,PGPASSWORD:connection.password};
  control=async sql=>(await execute(process.env.HR_TEST_PSQL||'psql',['-X','-qAt','-h',host,'-p',port,'-U',user,'-d','postgres','-v','ON_ERROR_STOP=1','-c',sql],{env})).stdout.trim();
  const identity=JSON.parse(await control("SELECT json_build_object('db',current_database(),'actor',current_user,'super',(SELECT rolsuper FROM pg_roles WHERE rolname=current_user),'existing_fixture',EXISTS(SELECT1 FROM pg_database WHERE datname='hr_fixture'),'user_objects',(SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname NOT IN('pg_catalog','information_schema') AND n.nspname NOT LIKE 'pg_%' AND c.relkind IN('r','v','m','p')))".replace('SELECT1','SELECT 1')));
  if(identity.db!=='postgres'||identity.actor!=='hr_test_owner'||!identity.super||identity.existing_fixture||Number(identity.user_objects)!==0)throw new Error('CI control database is not the empty dedicated fixture service');
  state.database='hr_fixture';state.control_identity_verified=true;
 }else{
  if(process.env.HR_TEST_PGURL)throw new Error('Connection URLs are not accepted by cache fixtures');
  directory=await mkdtemp('/private/tmp/leoflow-hr-postgres-real-cache-');await mkdir(directory+'/socket',{mode:0o700});connection=directory+'/socket';state.directory=directory;
 }
 Object.defineProperty(state,'connection',{value:connection,enumerable:false});clusters.push(state);
 const stop=async()=>{
  if(started){
   if(ciConfigured)await control('DROP DATABASE hr_fixture');
   else await execute(process.env.HR_TEST_PG_CTL||'pg_ctl',['-D',directory+'/data','-m','fast','-w','stop']);
   started=false;state.stopped=true;
  }
  await writeFile(proofPath('native-clusters.json'),JSON.stringify(clusters,null,2)+'\n',{mode:0o600});
 };
 try{
  if(ciConfigured){
   await control('CREATE DATABASE hr_fixture OWNER hr_test_owner');started=true;state.started=true;
   await control("DO $$BEGIN IF NOT EXISTS(SELECT1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres SUPERUSER LOGIN;ELSE ALTER ROLE postgres SUPERUSER;END IF;END$$".replace('SELECT1','SELECT 1'));
  }else{
   await execute(process.env.HR_TEST_INITDB||'initdb',['-D',directory+'/data','-A','trust','--no-locale','--encoding=UTF8','-U','hr_test_owner']);
   await execute(process.env.HR_TEST_PG_CTL||'pg_ctl',['-D',directory+'/data','-l',directory+'/postgres.log','-o',`-h "" -k ${directory}/socket -p 55469 -c max_connections=20`,'-w','start']);started=true;state.started=true;
   await execute(process.env.HR_TEST_PSQL||'psql',['-X','-h',directory+'/socket','-p','55469','-U','hr_test_owner','-d','postgres','-v','ON_ERROR_STOP=1','-c','CREATE ROLE postgres SUPERUSER LOGIN']);
  }
  db=new FixturePostgresClient(connection);
  const run=db.run.bind(db);let queue=Promise.resolve();db.run=(...args)=>{const next=queue.then(()=>run(...args));queue=next.catch(()=>{});return next;};
  const parameter=v=>Buffer.isBuffer(v)?'\\x'+v.toString('hex'):Array.isArray(v)?v.some(x=>x&&typeof x==='object')?JSON.stringify(v):'{'+v.map(x=>'"'+String(x).replaceAll('\\','\\\\').replaceAll('"','\\"')+'"').join(',')+'}':v&&typeof v==='object'?JSON.stringify(v):v;
  const quote=v=>{v=parameter(v);return v===null?'NULL':typeof v==='boolean'?(v?'true':'false'):typeof v==='number'?String(v):"'"+String(v).replaceAll("'","''")+"'";};
  db.query=async(sql,args=[])=>{const text=sql.replace(/\$(\d+)/g,(_,i)=>quote(args[Number(i)-1])).replace(/;\s*$/,'');if(!/^\s*(SELECT|WITH|SHOW)/i.test(text)&&!/\bRETURNING\b/i.test(text)){await db.exec(text+';');return{rows:[]};}const statement=/^\s*(INSERT|UPDATE|DELETE)/i.test(text)?`WITH fixture_query AS (${text}) SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM fixture_query;`:`SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM (${text}) fixture_query;`;return db.run(statement,true);};
  const close=db.close.bind(db);db.close=async()=>{if(closed)return;closed=true;try{await close();}finally{await stop();}};
  const identity=(await db.query("SELECT current_user actor,current_database() db,current_setting('server_version_num')::int version")).rows[0];
  if(identity.actor!=='hr_test_owner'||identity.db!==(ciConfigured?'hr_fixture':'postgres')||identity.version<170000||identity.version>=180000)throw new Error('Expected an owned PostgreSQL17 fixture');
  state.server_version_num=identity.version;await db.exec('SET SESSION AUTHORIZATION postgres');
  return db;
 }catch(error){await db?.close().catch(()=>{});await stop().catch(()=>{});throw error;}
}
