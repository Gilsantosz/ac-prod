import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

const migration=await readFile(new URL('../../supabase/migrations/20261127163750_report_delivery_service_role_recovery.sql',import.meta.url),'utf8');
const rollback=await readFile(new URL('../../supabase/rollbacks/20261127163750_report_delivery_service_role_recovery.sql',import.meta.url),'utf8');

// Minimal synthetic model of the objects the migration touches. The real
// Telegram history guard rejects channel='telegram' writes without service_role.
const schema=`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA auth; CREATE SCHEMA private; CREATE SCHEMA sector_workspace;
GRANT USAGE ON SCHEMA auth, private TO service_role, authenticated;
CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
 SELECT coalesce(nullif(current_setting('request.jwt.claim.role',true),''),(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role'))$$;
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULL::uuid$$;
REVOKE ALL ON FUNCTION private.file_job_actor_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION private.file_job_actor_v1() TO authenticated;
CREATE FUNCTION private.telegram_service_guard() RETURNS void LANGUAGE plpgsql AS $$
BEGIN IF auth.role() IS DISTINCT FROM 'service_role' THEN RAISE EXCEPTION 'SERVICE_ROLE_REQUIRED'; END IF; END $$;
CREATE TABLE public.report_schedules(id uuid PRIMARY KEY,name text,enabled boolean,report_type text,report_types text[],channel text,format text,
 cell_filter text[],period_mode text,shift_filter text[],next_run_at timestamptz,frequency text,time_local time,timezone text,updated_at timestamptz);
CREATE TABLE public.report_schedule_runs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),schedule_id uuid,channel text NOT NULL DEFAULT 'email' CHECK(channel IN('email','telegram')),
 trigger_source text,scheduled_for timestamptz,period_start timestamptz,period_end timestamptz,status text,idempotency_key text UNIQUE,locked_at timestamptz,
 lock_token text,started_at timestamptz,finished_at timestamptz,last_error text,report_snapshot jsonb,distribution_snapshot jsonb,parent_run_id uuid,
 created_at timestamptz,updated_at timestamptz);
CREATE TABLE public.report_deliveries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),run_id uuid);
CREATE FUNCTION private.telegram_history_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN IF NEW.channel='telegram' OR OLD.channel='telegram' THEN PERFORM private.telegram_service_guard(); END IF; RETURN NEW; END $$;
CREATE TRIGGER telegram_run_history_guard BEFORE UPDATE ON public.report_schedule_runs FOR EACH ROW EXECUTE FUNCTION private.telegram_history_guard();
CREATE VIEW sector_workspace.report_schedules AS SELECT * FROM public.report_schedules;
CREATE VIEW sector_workspace.report_schedule_runs AS SELECT * FROM public.report_schedule_runs;
CREATE FUNCTION public.compute_report_next_run(text,time,text,timestamptz) RETURNS timestamptz LANGUAGE sql AS $$SELECT $4 + interval '1 day'$$;
`;
const asService=`SELECT set_config('request.jwt.claim.role','service_role',false)`;
const telegram='00000000-0000-4000-8000-000000000001', email='00000000-0000-4000-8000-000000000002';

test('service_role can evaluate sector views, claimed occurrences keep their channel and stuck Telegram runs are closed once',async()=>{
 const db=new PGlite();
 try{
  await db.exec(schema);
  await db.query(`INSERT INTO public.report_schedules VALUES
   ($1,'Telegram',true,'shift_closure',NULL,'telegram','text','{}','last_productive_day','{}',now()-interval '1 minute','daily','09:21','America/Sao_Paulo',now()),
   ($2,'E-mail',true,'shift_closure',NULL,'email','pdf','{}','current_day','{}',now()-interval '1 minute','daily','09:21','America/Sao_Paulo',now())`,[telegram,email]);
  // Legacy stuck occurrences: one without trace (closed), one with a delivery (kept), one recent (kept).
  await db.query(`INSERT INTO public.report_schedule_runs(id,schedule_id,trigger_source,status,idempotency_key,locked_at,lock_token) VALUES
   ('00000000-0000-4000-8000-0000000000a1',$1,'scheduled','processing','old-1',now()-interval '2 days','lease'),
   ('00000000-0000-4000-8000-0000000000a2',$1,'scheduled','processing','old-2',now()-interval '2 days','lease'),
   ('00000000-0000-4000-8000-0000000000a3',$1,'scheduled','processing','recent',now()-interval '1 minute','lease')`,[telegram]);
  await db.query(`INSERT INTO public.report_deliveries(run_id) VALUES('00000000-0000-4000-8000-0000000000a2')`);

  await db.exec('SET ROLE service_role');
  await assert.rejects(db.query('SELECT private.file_job_actor_v1()'),/permission denied/);
  await db.exec('RESET ROLE');

  await db.exec(migration);

  const stuck=(await db.query(`SELECT id,channel,status,last_error,lock_token FROM public.report_schedule_runs WHERE idempotency_key IN('old-1','old-2','recent') ORDER BY idempotency_key`)).rows;
  assert.deepEqual(stuck.map(r=>[r.channel,r.status,r.last_error,r.lock_token]),[
   ['telegram','skipped','REPORT_SERVICE_PERMISSION_DENIED',null],
   ['email','processing',null,'lease'],
   ['email','processing',null,'lease'],
  ]);
  // The transaction-local service claim did not leak beyond the migration.
  assert.equal((await db.query('SELECT auth.role() AS role')).rows[0].role,null);

  await db.exec('SET ROLE service_role');
  assert.equal((await db.query('SELECT private.file_job_actor_v1() AS actor')).rows[0].actor,null);
  await db.exec('RESET ROLE');

  await db.exec(asService);
  const claimed=(await db.query(`SELECT * FROM public.claim_due_report_schedules('lease-now')`)).rows;
  assert.equal(claimed.length,2);
  const runs=Object.fromEntries((await db.query(`SELECT schedule_id,channel,period_start FROM public.report_schedule_runs WHERE lock_token='lease-now'`)).rows.map(r=>[r.schedule_id,r]));
  assert.equal(runs[telegram].channel,'telegram');
  assert.equal(runs[telegram].period_start,null);
  assert.equal(runs[email].channel,'email');
  assert.notEqual(runs[email].period_start,null);

  // Re-running is harmless; the rollback restores the legacy claim without touching history or the grant.
  await db.exec("SELECT set_config('request.jwt.claim.role','',false)");
  await db.exec(migration);
  await db.exec(rollback);
  assert.match((await db.query(`SELECT pg_get_functiondef('public.claim_due_report_schedules(text,interval)'::regprocedure) AS d`)).rows[0].d,/insert into public\.report_schedule_runs \(\s*schedule_id,\s*trigger_source/);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM public.report_schedule_runs WHERE last_error='REPORT_SERVICE_PERMISSION_DENIED'`)).rows[0].n,1);
  await db.exec('SET ROLE service_role');
  assert.equal((await db.query('SELECT private.file_job_actor_v1() AS actor')).rows[0].actor,null);
 }finally{await db.close();}
});
