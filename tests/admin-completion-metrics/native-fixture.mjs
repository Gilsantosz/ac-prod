import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {FixturePostgresClient} from '../hr/postgres-client.mjs';
const execute=promisify(execFile);

/** Own macOS Unix socket, or an explicitly enabled empty localhost CI service. */
export async function createNativeMetricsFixture({artifactDirectory}={}){
 let directory,started=false,connection;
 const state={engine:'PostgreSQL17',started:false,stopped:false,remote_calls:0};
 const clients=[];
 const stop=async()=>{
  if(started){await execute('pg_ctl',['-D',directory+'/data','-m','immediate','-w','stop']);started=false;state.stopped=true;}
  if(artifactDirectory)await writeFile(join(artifactDirectory,'native-cluster.json'),JSON.stringify(state,null,2)+'\n',{mode:0o600});
 };
 try{
  if(process.env.LEOFLOW_METRICS_DISPOSABLE_POSTGRES==='1'){
   assert.equal(process.env.CI,'true','external fixture connection is CI-only');
   connection={host:'127.0.0.1',port:Number(process.env.LEOFLOW_METRICS_PGPORT||5432),user:'hr_test_owner',database:'hr_fixture',password:process.env.LEOFLOW_METRICS_PGPASSWORD};
   state.transport='explicit empty CI localhost hr_fixture';
  }else{
   directory=await mkdtemp('/private/tmp/leoflow-hr-postgres-dashboard-');await mkdir(directory+'/socket',{mode:0o700});
   await execute('initdb',['-D',directory+'/data','-A','trust','--no-locale','--encoding=UTF8','-U','hr_test_owner']);
   await execute('pg_ctl',['-D',directory+'/data','-l',directory+'/postgres.log','-o',`-h "" -k ${directory}/socket -p 55469 -c max_connections=20`,'-w','start']);
   started=true;state.started=true;state.transport='owned Unix socket; TCP disabled';connection=directory+'/socket';
  }
  const decorate=db=>{
   clients.push(db);const run=db.run.bind(db);let queue=Promise.resolve();
   db.run=(...args)=>{const next=queue.then(()=>run(...args));queue=next.catch(()=>{});return next;};
   const parameter=value=>Array.isArray(value)?value.some(item=>item&&typeof item==='object')?JSON.stringify(value):'{'+value.map(item=>'"'+String(item).replaceAll('\\','\\\\').replaceAll('"','\\"')+'"').join(',')+'}':value&&typeof value==='object'?JSON.stringify(value):value;
   const quote=value=>{value=parameter(value);return value===null?'NULL':typeof value==='boolean'?(value?'true':'false'):typeof value==='number'?String(value):"'"+String(value).replaceAll("'","''")+"'";};
   db.query=async(sql,args=[])=>{
    const text=sql.replace(/\$(\d+)/g,(_,index)=>quote(args[Number(index)-1])).replace(/;\s*$/,'');
    if(!/^\s*(SELECT|WITH|SHOW)/i.test(text)&&!/\bRETURNING\b/i.test(text)){await db.exec(text+';');return{rows:[]};}
    const statement=/^\s*(INSERT|UPDATE|DELETE)/i.test(text)?`WITH fixture_query AS (${text}) SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM fixture_query;`:`SELECT coalesce(jsonb_agg(fixture_query),'[]'::jsonb)::text FROM (${text}) fixture_query;`;
    return db.run(statement,true);
   };
   return db;
  };
  const db=decorate(new FixturePostgresClient(connection));
  const empty=(await db.query("SELECT (SELECT count(*)::int FROM pg_tables WHERE schemaname IN('public','private')) app_tables,(SELECT count(*)::int FROM pg_roles WHERE rolname IN('authenticated','anon','service_role')) app_roles")).rows[0];
  assert.equal(empty.app_tables,0,'fixture database must be empty');assert.equal(empty.app_roles,0,'fixture roles must be absent');
  await db.exec("DO $$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='postgres') THEN CREATE ROLE postgres SUPERUSER LOGIN;END IF;END $$;SET SESSION AUTHORIZATION postgres;");
  state.version=(await db.query('SELECT version()')).rows[0].version;
  assert.match(state.version,/PostgreSQL 17\./,'native contract requires PostgreSQL17');
  db.createFixtureConnection=async()=>{const client=decorate(new FixturePostgresClient(connection));await client.exec('SET SESSION AUTHORIZATION postgres');return client;};
  db.fixtureState=state;const close=db.close.bind(db);
  db.close=async()=>{try{for(const client of clients)if(client!==db)await client.close();await close();}finally{await stop();}};
  return db;
 }catch(error){for(const client of clients)await client.close().catch(()=>{});await stop().catch(()=>{});throw error;}
}
