import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db=new PGlite();
const uid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks=0;
const check=(actual,expected)=>{assert.deepEqual(actual,expected);checks++;};
const result=async ids=>(await db.query('select public.get_mes_diagnostic_readings_v1($1) as value',[ids])).rows[0].value;
try{
 await db.exec(`CREATE ROLE authenticated;CREATE ROLE anon;CREATE SCHEMA auth;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;
 CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.user',true),'')::uuid$$;
 CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
 CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.permission',true)='yes'$$;
 CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$BEGIN IF current_setting('test.global',true)<>'yes' THEN RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN';END IF;END$$;
 CREATE TABLE public.production_stage_readings(id uuid primary key,piece_id uuid,operator text,machine_name text,created_at timestamptz,sector_id uuid);
 ALTER TABLE public.production_stage_readings ENABLE ROW LEVEL SECURITY;
 CREATE POLICY scoped_read ON public.production_stage_readings FOR SELECT TO authenticated USING(sector_id=private.ws_requested_sector());
 CREATE VIEW sector_workspace.production_stage_readings WITH(security_invoker=true) AS SELECT * FROM public.production_stage_readings;
 GRANT USAGE ON SCHEMA auth,private,sector_workspace TO authenticated;
 GRANT SELECT ON public.production_stage_readings,sector_workspace.production_stage_readings TO authenticated;`);
 await db.exec(await readFile(new URL('../../supabase/migrations/20261010195811_mes_alert_diagnostic_readings.sql',import.meta.url),'utf8'));
 for(const [id,piece,sector,time] of [[10,1,100,'2026-10-01'],[11,1,100,'2026-10-02'],[12,1,100,'2026-10-02'],[13,2,200,'2026-10-03']])await db.query('insert into public.production_stage_readings values($1,$2,$3,$4,$5,$6)',[uid(id),uid(piece),'Synthetic operator','Synthetic machine',time,uid(sector)]);
 await db.query("select set_config('test.user',$1,false),set_config('test.sector',$2,false),set_config('test.permission','yes',false),set_config('test.global','yes',false)",[uid(900),uid(100)]);
 await db.exec('SET ROLE authenticated');
 const actual=await result([uid(1),uid(2),uid(3)]);
 check(actual.complete,true);check(actual.requestedCount,3);check(actual.readings.map(r=>r.id),[uid(12)]);
 check((await result([])).readings,[]);
 await assert.rejects(()=>result(Array.from({length:1001},()=>uid(1))),/ALERT_READING_INPUT_INVALID/);checks++;
 await assert.rejects(()=>result(null),/ALERT_READING_INPUT_INVALID/);checks++;
 await assert.rejects(()=>result([null]),/ALERT_READING_INPUT_INVALID/);checks++;
 for(const [key,value,message] of [['test.global','no','SECTOR_GLOBAL_AGGREGATE_FORBIDDEN'],['test.permission','no','WORKSPACE_ALERT_DIAGNOSTIC_DENIED'],['test.user','','WORKSPACE_ALERT_DIAGNOSTIC_DENIED'],['test.sector','','WORKSPACE_ALERT_DIAGNOSTIC_DENIED']]){
  const before=(await db.query('select current_setting($1) as value',[key])).rows[0].value;
  await db.query('select set_config($1,$2,false)',[key,value]);
  await assert.rejects(()=>result([uid(1)]),new RegExp(message));checks++;
  await db.query('select set_config($1,$2,false)',[key,before]);
 }
 await db.exec('RESET ROLE;SET ROLE anon');await assert.rejects(()=>result([uid(1)]),/permission denied/);checks++;
 await db.exec('RESET ROLE');
 check((await db.query("select prosecdef from pg_proc where oid='public.get_mes_diagnostic_readings_v1(uuid[])'::regprocedure")).rows[0].prosecdef,false);
 console.log(JSON.stringify({passed:true,checks,latest_tie_break:true,invoker_rls_and_sector:true,anonymous_denied:true}));
}catch(error){console.error(JSON.stringify({passed:false,message:error.message}));process.exitCode=1;}finally{await db.close();}
