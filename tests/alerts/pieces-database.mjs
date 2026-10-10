import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
const result = async () => (await db.query('select public.get_mes_diagnostic_pieces_v1() as value')).rows[0].value;
try {
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA private;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.user',true),'')::uuid$$;
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.permission',true)='yes'$$;
    CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$BEGIN IF current_setting('test.global',true)<>'yes' THEN RAISE EXCEPTION 'SECTOR_GLOBAL_AGGREGATE_FORBIDDEN'; END IF; END$$;
    CREATE TABLE public.production_pieces(id uuid primary key,piece_uid text,piece_name text,current_stage text,status text,is_active boolean,updated_at timestamptz,lot_id uuid,production_order_id uuid,pcp_import_batch_id uuid,manual_joinery boolean,manual_joinery_reason text,sector_id uuid);
    ALTER TABLE public.production_pieces ENABLE ROW LEVEL SECURITY;
    CREATE POLICY scoped_read ON public.production_pieces FOR SELECT TO authenticated USING(sector_id=private.ws_requested_sector());
    GRANT USAGE ON SCHEMA auth,private TO authenticated; GRANT SELECT ON public.production_pieces TO authenticated;`);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261010200948_mes_alert_diagnostic_complete_pieces.sql', import.meta.url), 'utf8'));
  for (const [id, sector, status, active] of [[1,100,'planned',true],[2,200,'planned',true],[3,100,'completed',true],[4,100,'replaced',true],[5,100,'planned',false],[6,100,'planned',null]]) {
    await db.query('insert into public.production_pieces(id,sector_id,status,is_active) values($1,$2,$3,$4)', [uid(id),uid(sector),status,active]);
  }
  await db.query("select set_config('test.user',$1,false),set_config('test.sector',$2,false),set_config('test.permission','yes',false),set_config('test.global','yes',false)",[uid(900),uid(100)]);
  await db.exec('SET ROLE authenticated');
  const actual = await result();
  check(actual.complete,true); check(actual.count,2); check(actual.pieces.map(p=>p.id),[uid(1),uid(6)]);
  for (const [key,value,message] of [['test.global','no','SECTOR_GLOBAL_AGGREGATE_FORBIDDEN'],['test.permission','no','WORKSPACE_ALERT_DIAGNOSTIC_DENIED'],['test.user','','WORKSPACE_ALERT_DIAGNOSTIC_DENIED'],['test.sector','','WORKSPACE_ALERT_DIAGNOSTIC_DENIED']]) {
    const before = (await db.query('select current_setting($1) as value',[key])).rows[0].value;
    await db.query('select set_config($1,$2,false)',[key,value]);
    await assert.rejects(result,new RegExp(message)); checks++;
    await db.query('select set_config($1,$2,false)',[key,before]);
  }
  await db.exec('RESET ROLE; SET ROLE anon'); await assert.rejects(result,/permission denied/); checks++;
  await db.exec('RESET ROLE');
  check((await db.query("select prosecdef from pg_proc where oid='public.get_mes_diagnostic_pieces_v1()'::regprocedure")).rows[0].prosecdef,false);
  await db.query("insert into public.production_pieces(id,sector_id,status,is_active) select ('00000000-0000-4000-8000-'||lpad((n+100000)::text,12,'0'))::uuid,$1,'planned',true from generate_series(1,20000) n",[uid(100)]);
  await db.exec('SET ROLE authenticated');
  const overflow = await result();
  check(overflow.complete,false); check(overflow.count,20001); check(overflow.pieces.length,20001);
  console.log(JSON.stringify({passed:true,checks,invoker_rls_and_sector:true,inactive_and_replaced_excluded:true,bounded_complete_snapshot:true}));
} catch (error) { console.error(JSON.stringify({passed:false,message:error.message})); process.exitCode=1; }
finally { await db.close(); }
