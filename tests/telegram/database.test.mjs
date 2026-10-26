import { readFile, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { prepareTelegramBatch, deliverTelegramBatch } from '../../supabase/functions/_shared/reportDistribution.ts';
import { prepareTelegramReport, deliverTelegramRun, blockTelegramRun } from '../../supabase/functions/_shared/telegramReportsCore.ts';
import { buildReportSnapshot } from '../../supabase/functions/_shared/productionReports/reportData.mjs';
import { resolveReportPeriod } from '../../supabase/functions/_shared/reportTime.mjs';
import { constrainReportPreview } from '../../supabase/functions/_shared/reportPreviewScope.mjs';
import { MANUAL_DELIVERY_VERSION } from '../../supabase/functions/_shared/productionReports/manualDeliveryMessage.mjs';
const db = new PGlite();
let checks = 0;
let snapshotRaceHook = null;
const file = async p => readFile(new URL(p, import.meta.url), 'utf8');
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const denied = async (sql, params = [], code) => { await assert.rejects(db.query(sql, params), e => !code || e.message.includes(code)); checks++; };
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const admin = '00000000-0000-0000-0000-000000000001', viewer = '00000000-0000-0000-0000-000000000002';
const scope = async (sector, role = 'service_role', user = '') => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('request.headers',$3,false)", [user, role, JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${sector}` } : {})]);
  await db.exec(`SET ROLE ${role}`);
};
// Execute the real delivery core against the real migration. Only the HTTP
// transport is mocked; claims, leases and per-part persistence use PostgreSQL.
const client = {
  async rpc(name, args = {}) {
    try {
      const keys = Object.keys(args);
      const { rows } = await db.query(`SELECT public.${name}(${keys.map((key, i) => `${key}=>$${i + 1}`).join(',')}) AS result`, Object.values(args));
      return { data: rows[0].result, error: null };
    } catch (error) { return { data: null, error }; }
  },
  from(table) {
    const plan = { filters: [], values: [], columns: '*', update: null, insert: null, single: false };
    const query = {
      select(columns = '*') { plan.columns = columns; return query; },
      insert(payload) { plan.insert=payload; return query; },
      update(payload) { plan.update = payload; return query; },
      single() { plan.single = true; return query; },
      eq(field, value) { plan.values.push(value); plan.filters.push(`${field}=$${plan.values.length}`); return query; },
      in(field, value) { plan.values.push(value); plan.filters.push(`${field}=ANY($${plan.values.length})`); return query; },
      neq(field, value) { plan.values.push(value); plan.filters.push(`${field}<>$${plan.values.length}`); return query; },
      is(field, value) { assert.equal(value, null); plan.filters.push(`${field} IS NULL`); return query; },
      async then(resolve, reject) {
        try {
          if (table==='report_schedule_runs' && plan.update?.report_snapshot && snapshotRaceHook) {
            const hook=snapshotRaceHook;snapshotRaceHook=null;await hook(plan);
          }
          const where = plan.filters.length ? ` WHERE ${plan.filters.join(' AND ')}` : '';
          let sql = `SELECT ${plan.columns} FROM public.ws_data_${table}${where}`;
          if (plan.update) {
            const assignments = Object.entries(plan.update).map(([field, value]) => { plan.values.push(value); return `${field}=$${plan.values.length}`; });
            sql = `UPDATE public.${table} SET ${assignments.join(',')}${where} RETURNING ${plan.columns}`;
          }
          if (plan.insert) {
            const entries=Object.entries(plan.insert);
            plan.values=entries.map(([field,value])=>field==='telegram_parts'?JSON.stringify(value):value);
            sql=`INSERT INTO public.${table}(${entries.map(([field])=>field).join(',')}) VALUES(${entries.map((_,i)=>`$${i+1}`).join(',')}) RETURNING ${plan.columns}`;
          }
          const { rows } = await db.query(sql, plan.values);
          return resolve({ data: plan.single ? rows[0] : rows, error: null });
        } catch (error) { return resolve({ data: null, error }); }
      },
    };
    return query;
  },
};
try {
  await db.exec(await file('../sectors/workspace-fixture.sql'));
  await db.exec("ALTER TABLE public.profiles ADD COLUMN permissions jsonb NOT NULL DEFAULT '{}', ADD COLUMN managed_cells text[], ADD COLUMN cell text, ADD COLUMN email text, ADD COLUMN report_email text, ADD COLUMN report_delivery_enabled boolean DEFAULT false, ADD COLUMN receives_daily_report boolean DEFAULT false, ADD COLUMN access_scope jsonb DEFAULT '{}'");
  const initial = await file('../../supabase/migrations/003_audit_and_reports.sql');
  const schedules = initial.slice(initial.indexOf('CREATE TABLE IF NOT EXISTS report_schedules ('), initial.indexOf('CREATE TRIGGER trg_report_schedules_updated_at')).replace('REFERENCES auth.users(id)', 'REFERENCES public.profiles(id)');
  await db.exec(schedules);
  const reporting = await file('../../supabase/migrations/039_users_reports_email_rbac.sql');
  await db.exec(reporting.slice(reporting.indexOf('CREATE TABLE IF NOT EXISTS public.email_recipient_groups ('), reporting.indexOf('-- ─── 4. Execuções')));
  await db.exec('GRANT ALL ON email_recipient_groups,email_recipient_group_members TO service_role');
  await db.exec(reporting.slice(reporting.indexOf('CREATE TABLE IF NOT EXISTS public.report_schedule_runs ('), reporting.indexOf('-- ─── 6. Backfill')));
  await db.exec("ALTER TABLE report_schedules ADD COLUMN filter_snapshot jsonb, ADD COLUMN report_types text[], ADD COLUMN recipient_group_ids uuid[] DEFAULT '{}'; ALTER TABLE report_deliveries ADD COLUMN delivery_state text DEFAULT 'queued'; CREATE FUNCTION public.compute_report_next_run(text,time,text,timestamptz) RETURNS timestamptz LANGUAGE sql AS $$ SELECT $4+interval '1 day' $$;");
  await db.exec(`CREATE SCHEMA vault; CREATE TABLE vault.secrets(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text UNIQUE,secret text); CREATE VIEW vault.decrypted_secrets AS SELECT id,name,secret AS decrypted_secret FROM vault.secrets; CREATE FUNCTION vault.create_secret(s text,n text,d text) RETURNS uuid LANGUAGE sql AS $$ INSERT INTO vault.secrets(name,secret) VALUES(n,s) RETURNING id $$; CREATE FUNCTION vault.update_secret(i uuid,s text) RETURNS void LANGUAGE sql AS $$ UPDATE vault.secrets SET secret=s WHERE id=i $$; GRANT ALL ON report_schedules,report_schedule_runs,report_deliveries TO authenticated,service_role; ALTER TABLE report_schedules ENABLE ROW LEVEL SECURITY; ALTER TABLE report_schedule_runs ENABLE ROW LEVEL SECURITY; ALTER TABLE report_deliveries ENABLE ROW LEVEL SECURITY; CREATE POLICY fixture_original_policy ON report_schedules FOR ALL TO authenticated USING(true) WITH CHECK(true); CREATE POLICY fixture_original_policy ON report_schedule_runs FOR ALL TO authenticated USING(true) WITH CHECK(true); CREATE POLICY fixture_original_policy ON report_deliveries FOR ALL TO authenticated USING(true) WITH CHECK(true);`);
  await db.exec(`CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT role FROM public.profiles WHERE id=auth.uid()$$;CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT coalesce((permissions->>$1)::boolean,false) OR role='admin' FROM public.profiles WHERE id=auth.uid()$$;`);
  await db.exec(`CREATE FUNCTION public.block_external_email_group_member() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public AS $$BEGIN IF NEW.profile_id IS NULL OR NEW.external_email IS NOT NULL THEN RAISE EXCEPTION 'Legacy profile required';END IF;RETURN NEW;END$$;CREATE TRIGGER trg_block_external_email_group_member BEFORE INSERT OR UPDATE ON public.email_recipient_group_members FOR EACH ROW EXECUTE FUNCTION public.block_external_email_group_member();`);
  for (const name of ['20261001135844_sector_profile_grants_editor_v1', '20261001171651_sector_workspace_isolation_v1', '20261001173446_sector_legacy_import_assignment_v1', '20261002130410_sector_workspace_review_guards', '20261008161823_telegram_production_reports','20261010155743_report_delivery_contacts','20261010164423_telegram_bot_safeupdate','20261010165909_telegram_last_productive_day','20261010174304_telegram_scheduled_productive_date','20261011185102_report_external_contacts','20261011185625_report_external_group_guard','20261011191316_report_contact_workspace_api_views','20261014191056_telegram_distribution_period_v2']) await db.exec(await file(`../../supabase/migrations/${name}.sql`));
  // These legacy delivery cases have no saved manual report. The candidate
  // endpoint itself is exercised by the extension fixture with its real body.
  await db.exec('CREATE FUNCTION public.telegram_manual_report_v1(p_date date) RETURNS jsonb LANGUAGE sql AS $$ SELECT NULL::jsonb $$; GRANT EXECUTE ON FUNCTION public.telegram_manual_report_v1(date) TO service_role;');
  await db.exec(`ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS report_date date,ADD COLUMN IF NOT EXISTS report_start_date date,ADD COLUMN IF NOT EXISTS report_end_date date;DROP POLICY fixture_original_policy ON report_schedules;CREATE POLICY report_schedules_write_admin ON report_schedules FOR ALL TO authenticated USING(public.get_my_role() IN('admin','manager')) WITH CHECK(public.get_my_role() IN('admin','manager'));`);
  await db.exec(await file('../../supabase/migrations/20261011185105_report_email_scoped_create.sql'));
  await db.exec(await file('../../supabase/migrations/20261011194205_profile_edit_contact_phone.sql'));
  await scope(A,'authenticated',admin);
  await denied("INSERT INTO report_schedules(name,report_type,enabled) VALUES('Snapshot fails','daily_production',false) RETURNING id",[],'workspace_selected_read');
  const emailDraft=(await one('SELECT create_email_report_schedule_v1($1) AS result',[{name:'Scoped email draft',enabled:false,recipient_profile_ids:[admin]}])).result;
  eq(emailDraft.channel,'email');eq(emailDraft.created_by,admin);eq(emailDraft.enabled,false);
  await scope(B,'authenticated',admin);eq((await one('SELECT count(*)::int AS n FROM report_schedules WHERE id=$1',[emailDraft.id])).n,0);
  await scope(A,'authenticated',viewer);
  await denied('SELECT create_email_report_schedule_v1($1)',[{name:'Unauthorized draft'}],'row-level security');
  await scope(null,'authenticated',admin);await denied('SELECT create_email_report_schedule_v1($1)',[{name:'No sector'}],'WORKSPACE_CONTEXT_REQUIRED');
  await scope(A);
  const destA = (await one("INSERT INTO telegram_destinations(name,chat_id,created_by) VALUES('LSM','-1001',$1) RETURNING id", [admin])).id;
  const schedA = (await one("INSERT INTO report_schedules(name,channel,telegram_destination_id,format,report_type,frequency,enabled,created_by) VALUES('LSM','telegram',$1,'text','daily_production','daily',false,$2) RETURNING id", [destA, admin])).id;
  await denied('UPDATE report_schedules SET enabled=true WHERE id=$1', [schedA], 'TELEGRAM_DESTINATION_NOT_READY');
  await scope(B);
  const destB = (await one("INSERT INTO telegram_destinations(name,chat_id) VALUES('CS','-1002') RETURNING id")).id;
  await denied("INSERT INTO report_schedules(name,channel,telegram_destination_id,format,report_type,frequency,enabled,created_by) VALUES('Wrong','telegram',$1,'text','daily_production','daily',false,$2)", [destA, admin], 'SECTOR');
  await scope(A, 'authenticated', admin);
  eq((await one('SELECT count(*)::int AS n FROM telegram_destinations')).n, 1);
  await denied('SELECT telegram_transport_secret_v1()', [], 'permission denied');
  await denied('SELECT prepare_telegram_report_run_v1($1,$2,$3)', [schedA, 'key-a', admin], 'permission denied');
  await scope(null, 'authenticated', admin);
  eq((await one('SELECT count(*)::int AS n FROM telegram_destinations')).n, 0);
  await scope(A, 'authenticated', viewer);
  eq((await one('SELECT count(*)::int AS n FROM telegram_destinations')).n, 0);
  await scope(A);
  await db.query('SELECT telegram_transport_secret_v1($1,$2,$3)', ['123:' + 'x'.repeat(30), admin, A]);
  await db.query('UPDATE telegram_destinations SET verified_at=now(),tested_at=now(),active=true,token_version=2 WHERE id=$1', [destA]);
  await denied('UPDATE report_schedules SET enabled=true WHERE id=$1', [schedA], 'TELEGRAM_CAPACITY_NOT_CONFIRMED');
  await db.query('SELECT telegram_transport_secret_v1(NULL,$1,$2,true)', [admin, A]);
  await db.query('UPDATE report_schedules SET enabled=true WHERE id=$1', [schedA]); checks++;
  const prepare = async key => (await one('SELECT prepare_telegram_report_run_v1($1,$2,$3) AS run', [schedA, key, admin])).run;
  const run = await prepare('same-business-key');
  eq((await prepare('same-business-key')).id, run.id);
  const snapshot = { coverage: { complete: true }, destination: { id: destA, chat_id: '-1001', token_version: 2 } };
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2', [snapshot, run.id]);
  await denied('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2', [{ changed: true }, run.id], 'REPORT_SNAPSHOT_IMMUTABLE');
  const parts = [{ index: 0, text: 'A', state: 'pending', attempts: 0 }, { index: 1, text: 'B', state: 'pending', attempts: 0 }];
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)", [run.id, schedA, snapshot.destination, JSON.stringify(parts)]);
  const claim = async (id, lock) => (await one('SELECT claim_telegram_report_run_v1($1,$2,$3,true) AS run', [id, lock, admin])).run;
  eq((await claim(run.id, 'lease-a')).status, 'processing');
  eq(await claim(run.id, 'lease-b'), null);
  const part = async (id, lock, index, state, message = null) => (await one('SELECT update_telegram_report_part_v1($1,$2,$3,$4,$5) AS result', [id, lock, index, state, message])).result;
  await part(run.id, 'lease-a', 0, 'inflight');
  eq((await part(run.id, 'lease-a', 0, 'sent', '501')).status, 'processing');
  await denied('SELECT update_telegram_report_part_v1($1,$2,0,$3)', [run.id, 'lease-a', 'inflight'], 'REPORT_PART_CONFLICT');
  await part(run.id, 'lease-a', 1, 'inflight');
  eq((await part(run.id, 'lease-a', 1, 'sent', '502')).status, 'sent');
  eq(await claim(run.id, 'lease-c'), null);
  await scope(B, 'authenticated', admin);
  eq((await one("SELECT count(*)::int AS n FROM report_schedule_runs WHERE channel='telegram'")).n, 0);
  await scope(A, 'authenticated', viewer);
  eq((await one("SELECT count(*)::int AS n FROM report_schedule_runs WHERE channel='telegram'")).n, 0);
  await scope(A);
  const unknown = await prepare('unknown-business-key');
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2', [snapshot, unknown.id]);
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)", [unknown.id, schedA, snapshot.destination, JSON.stringify(parts.slice(0, 1))]);
  await claim(unknown.id, 'old-lease'); await part(unknown.id, 'old-lease', 0, 'inflight');
  await db.query("UPDATE report_schedule_runs SET locked_at=now()-interval '11 minutes' WHERE id=$1", [unknown.id]);
  eq(await claim(unknown.id, 'recovery'), null);
  eq((await one('SELECT status FROM report_schedule_runs WHERE id=$1', [unknown.id])).status, 'uncertain');
  eq(await claim(unknown.id, 'no-resend'), null);
  const retry = await prepare('rate-limited-business-key');
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2', [snapshot, retry.id]);
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)", [retry.id, schedA, snapshot.destination, JSON.stringify(parts)]);
  await claim(retry.id, 'retry-1'); await part(retry.id, 'retry-1', 0, 'inflight'); await part(retry.id, 'retry-1', 0, 'sent', '601'); await part(retry.id, 'retry-1', 1, 'inflight');
  eq((await part(retry.id, 'retry-1', 1, 'retry_wait')).status, 'retry_wait');
  eq(await claim(retry.id, 'too-soon'), null);
  await db.query("UPDATE report_schedule_runs SET next_retry_at=now()-interval '1 second' WHERE id=$1", [retry.id]);
  await claim(retry.id, 'retry-2'); await part(retry.id, 'retry-2', 1, 'inflight'); await part(retry.id, 'retry-2', 1, 'sent', '602');
  eq((await one('SELECT telegram_parts FROM report_deliveries WHERE run_id=$1',[retry.id])).telegram_parts.map(p=>({state:p.state,attempts:p.attempts,messageId:p.messageId})), [{state:'sent',attempts:1,messageId:'601'},{state:'sent',attempts:2,messageId:'602'}]);
  const makeDelivery = async key => {
    const run = await prepare(key);
    await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2', [snapshot, run.id]);
    await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)", [run.id, schedA, snapshot.destination, JSON.stringify(parts)]);
    return run;
  };
  const accepted = id => new Response(JSON.stringify({ ok: true, result: { message_id: id, chat: { id: -1001 } } }), { status: 200 });
  // The durable state machine applies identically to text and PNG attachments.
  const imageBytes=Buffer.from('89504e470d0a1a0a','hex');
  const imageHash=Buffer.from(await crypto.subtle.digest('SHA-256',imageBytes)).toString('hex');
  const chartSnapshot={...snapshot,charts:[{pngBase64:imageBytes.toString('base64'),sha256:imageHash,caption:'Produção × meta'}]};
  const chartParts=[parts[0],{index:1,kind:'photo',chartIndex:0,caption:'Produção × meta',state:'pending',attempts:0}];
  const photoRetry=await prepare('core-photo-retry');
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2',[chartSnapshot,photoRetry.id]);
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)",[photoRetry.id,schedA,snapshot.destination,JSON.stringify(chartParts)]);
  const photoMethods=[];let rejectPhoto=true;
  const photoTransport=async(url)=>{photoMethods.push(url.split('/').at(-1));if(url.endsWith('/sendPhoto')&&rejectPhoto){rejectPhoto=false;return new Response(JSON.stringify({ok:false,error_code:429,parameters:{retry_after:1}}),{status:429});}return accepted(700+photoMethods.length);};
  eq((await deliverTelegramRun(client,photoRetry.id,{manual:true,actor:admin,transport:photoTransport})).status,'retry_wait');
  await db.query("UPDATE report_schedule_runs SET next_retry_at=now()-interval '1 second' WHERE id=$1",[photoRetry.id]);
  eq((await deliverTelegramRun(client,photoRetry.id,{manual:true,actor:admin,transport:photoTransport})).status,'sent');
  eq(photoMethods,['sendMessage','sendPhoto','sendPhoto']);
  eq((await one('SELECT telegram_parts FROM report_deliveries WHERE run_id=$1',[photoRetry.id])).telegram_parts.map(p=>({state:p.state,attempts:p.attempts,kind:p.kind||'text'})),[{state:'sent',attempts:1,kind:'text'},{state:'sent',attempts:2,kind:'photo'}]);
  const cleanPhoto=await prepare('core-photo-without-caption');
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2',[{...chartSnapshot,deliveryPresentation:{photoCaption:false}},cleanPhoto.id]);
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4)",[cleanPhoto.id,schedA,snapshot.destination,JSON.stringify([parts[0],{index:1,kind:'photo',chartIndex:0,state:'pending',attempts:0}])]);
  let cleanPhotoForm;
  eq((await deliverTelegramRun(client,cleanPhoto.id,{manual:true,actor:admin,transport:async(url,options)=>{if(url.endsWith('/sendPhoto'))cleanPhotoForm=options.body;return accepted(750);}})).status,'sent');
  eq(cleanPhotoForm.get('caption'),null);
  eq(cleanPhotoForm.get('chat_id'),'-1001');
  eq(Buffer.from(await cleanPhotoForm.get('photo').arrayBuffer()),imageBytes);
  const concurrent = await makeDelivery('core-concurrent');
  let releaseFirst, startedFirst;
  const firstStarted = new Promise(resolve => { startedFirst = resolve; });
  const firstMayFinish = new Promise(resolve => { releaseFirst = resolve; });
  let calls = 0;
  const first = deliverTelegramRun(client, concurrent.id, { actor: admin, manual: true, transport: async () => {
    calls++;
    if (calls === 1) { startedFirst(); await firstMayFinish; }
    return accepted(700 + calls);
  } });
  await firstStarted;
  eq((await deliverTelegramRun(client, concurrent.id, { actor: admin, manual: true, transport: async () => { throw new Error('Duplicate external call'); } })).status, 'processing');
  eq((await blockTelegramRun(client, concurrent.id, new Error('REPORT_OPERATION_FAILED'))).status, 'processing');
  releaseFirst(); eq((await first).status, 'sent'); eq(calls, 2);
  const limited = await makeDelivery('core-rate-limited');
  let rateCalls = 0;
  const rateResult = await deliverTelegramRun(client, limited.id, { actor: admin, manual: true, transport: async () => {
    rateCalls++;
    return rateCalls === 1 ? accepted(801) : new Response(JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 15 } }), { status: 429 });
  } });
  eq(rateResult.status, 'retry_wait');
  await db.query("UPDATE report_schedule_runs SET next_retry_at=now()-interval '1 second' WHERE id=$1", [limited.id]);
  eq((await deliverTelegramRun(client, limited.id, { actor: admin, manual: true, transport: async () => { rateCalls++; return accepted(802); } })).status, 'sent');
  eq(rateCalls, 3); // Part one is never sent again.
  const paused = await makeDelivery('core-paused-between-parts');
  let pausedCalls = 0;
  const pausedResult = await deliverTelegramRun(client, paused.id, { actor: admin, manual: true, transport: async () => {
    pausedCalls++;
    await db.query('UPDATE telegram_destinations SET active=false WHERE id=$1', [destA]);
    return accepted(901);
  } });
  eq(pausedResult.status, 'blocked'); eq(pausedCalls, 1);
  eq((await one('SELECT telegram_parts FROM report_deliveries WHERE run_id=$1', [paused.id])).telegram_parts.map(p => p.state), ['sent', 'pending']);
  await db.query('UPDATE telegram_destinations SET active=true WHERE id=$1', [destA]);
  const lost = await makeDelivery('core-acceptance-persistence-lost');
  const originalRpc = client.rpc;
  client.rpc = async (name, args) => name === 'update_telegram_report_part_v1' && args.p_state === 'sent' ? { data: null, error: new Error('SIMULATED_DATABASE_LOSS') } : originalRpc(name, args);
  eq((await deliverTelegramRun(client, lost.id, { actor: admin, manual: true, transport: async () => accepted(1001) })).status, 'uncertain');
  client.rpc = originalRpc;
  await db.query("UPDATE report_schedule_runs SET locked_at=now()-interval '11 minutes' WHERE id=$1", [lost.id]);
  let lostRetryCalls = 0;
  eq((await deliverTelegramRun(client, lost.id, { actor: admin, manual: true, transport: async () => { lostRetryCalls++; return accepted(1002); } })).status, 'uncertain');
  eq(lostRetryCalls, 0);
  await db.query('UPDATE profiles SET active=false WHERE id=$1',[admin]);
  await denied('SELECT prepare_telegram_report_run_v1($1,$2,$3)',[schedA,'revoked',admin],'REPORT_ACCESS_DENIED');
  await db.query('UPDATE profiles SET active=true WHERE id=$1',[admin]);
  await scope(A, 'authenticated', admin);
  await denied('UPDATE report_schedule_runs SET status=$1 WHERE id=$2', ['preview', unknown.id], 'SERVICE_ROLE_REQUIRED');
  await scope(A);
  await db.query('DELETE FROM report_schedules WHERE id=$1', [schedA]);
  eq((await one('SELECT schedule_id,status,report_snapshot FROM report_schedule_runs WHERE id=$1', [run.id])), { schedule_id: null, status: 'sent', report_snapshot: snapshot });
  eq((await one('SELECT count(*)::int AS n FROM report_deliveries WHERE run_id=$1', [run.id])).n, 1);
  // Contact ownership, cross-sector recipients, atomic groups and per-member delivery gates.
  await scope(A);
  await db.query("UPDATE profiles SET managed_cells=ARRAY['Corte LSM'],report_delivery_enabled=true,email='synthetic@example.invalid' WHERE id=$1",[viewer]);
  await denied('SELECT report_contact_v1($1,$2,$3,$4,NULL,true)',[admin,'00000000-0000-0000-0000-000000000003',A,'+5511999999999'],'REPORT_RECIPIENT_DENIED');
  await denied('SELECT report_contact_v1($1,$2,$3,$4,NULL,true)',[admin,viewer,A,'11999999999'],'REPORT_PHONE_INVALID');
  await db.query('SELECT report_contact_v1($1,$2,$3,$4,NULL,true)',[admin,viewer,A,'+5511999999999']);
  await db.query('SELECT telegram_webhook_config_v1($1,$2,$3,$4)',['a'.repeat(64),'synthetic_leoflow_bot',admin,A]);
  await db.query('SELECT confirm_telegram_webhook_v1($1,$2)',[admin,A]);
  await denied('SELECT telegram_link_create_v1($1,$2,$3,$4)',[admin,'00000000-0000-0000-0000-000000000003',A,'b'.repeat(64)],'REPORT_PHONE_REQUIRED');
  await db.query('SELECT telegram_link_create_v1($1,$2,$3,$4)',[admin,viewer,A,'b'.repeat(64)]);
  await scope(null);
  eq((await one('SELECT telegram_link_receive_v1($1,$2,$3) AS result',['b'.repeat(64),'12345','12345'])).result.contactRequired,true);
  await denied('SELECT telegram_link_receive_v1(NULL,$1,$2,$3)',['12345','12345','+5511888888888'],'REPORT_PHONE_MISMATCH');
  eq((await one('SELECT telegram_link_receive_v1(NULL,$1,$2,$3) AS result',['12345','12345','+5511999999999'])).result.linked,true);
  await denied('SELECT telegram_link_receive_v1($1,$2,$3)',['b'.repeat(64),'12345','12345'],'TELEGRAM_LINK_EXPIRED');
  await scope(A);
  const privateDest=(await one('SELECT id FROM sector_workspace.telegram_destinations WHERE profile_id=$1',[viewer])).id;
  const group=(await one('SELECT save_report_distribution_group_v1($1,$2,$3,$4,$5) AS result',[admin,A,'Synthetic distribution','',JSON.stringify([{profile_id:viewer},{profile_id:admin}])])).result;
  await denied('SELECT save_report_distribution_group_v1($1,$2,$3,$4,$5,$6)',[admin,A,'Should roll back','',JSON.stringify([{profile_id:'00000000-0000-0000-0000-000000000003'}]),group.id],'REPORT_RECIPIENT_DENIED');
  eq((await one('SELECT count(*)::int AS n FROM email_recipient_group_members WHERE group_id=$1',[group.id])).n,2);
  const privateAdmin=(await one("INSERT INTO telegram_destinations(name,chat_id,profile_id,link_verified_at,verified_at,tested_at,active,token_version) VALUES('Admin private','67890',$1,now(),now(),now(),true,2) RETURNING id",[admin])).id;
  const personalSchedule=(await one("INSERT INTO report_schedules(name,channel,format,report_type,frequency,recipient_group_ids,created_by,enabled) VALUES('Personal','telegram','text','daily_production','daily',ARRAY[$1::uuid],$2,false) RETURNING id",[group.id,admin])).id;
  await denied('UPDATE report_schedules SET enabled=true WHERE id=$1',[personalSchedule],'TELEGRAM_RECIPIENT_NOT_READY');
  await db.query('UPDATE telegram_destinations SET tested_at=now(),active=true WHERE id=$1',[privateDest]);
  await db.query('UPDATE report_schedules SET enabled=true WHERE id=$1',[personalSchedule]);
  const targets=(await one('SELECT report_distribution_targets_v1($1) AS result',[personalSchedule])).result;
  eq(targets.find(t=>t.profile_id===viewer).cells,['Corte LSM']);
  eq(targets.some(t=>t.cells.includes('Corte CS')),false);
  const parent=(await one('SELECT prepare_telegram_distribution_v1($1,$2) AS result',[personalSchedule,admin])).result;
  eq(parent.distribution_snapshot.targets.length,2);
  eq((await one('SELECT count(*)::int AS n FROM report_schedule_runs WHERE parent_run_id=$1',[parent.id])).n,2);
  eq((await one('SELECT prepare_telegram_distribution_v1($1,$2,$3) AS result',[personalSchedule,admin,parent.id])).result.id,parent.id);
  const target=parent.distribution_snapshot.targets.find(t=>t.profile_id===viewer);
  const personalRun=(await one('SELECT prepare_telegram_report_run_v1($1,$2,$3,$4) AS result',[personalSchedule,'personal-synthetic-key',admin,target.run_id])).result;
  const personalSnapshot={coverage:{complete:true},filters:{cells:['Corte LSM']},destination:{id:privateDest,chat_id:'12345',token_version:2}};
  await db.query('UPDATE report_schedule_runs SET report_snapshot=$1 WHERE id=$2',[personalSnapshot,personalRun.id]);
  await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,profile_id,destination_snapshot,telegram_parts) VALUES($1,$2,'telegram',$3,$4,$5)",[personalRun.id,personalSchedule,viewer,personalSnapshot.destination,JSON.stringify(parts)]);
  await claim(personalRun.id,'personal-lease');
  await part(personalRun.id,'personal-lease',0,'inflight'); await part(personalRun.id,'personal-lease',0,'sent','2001');
  await db.query('DELETE FROM email_recipient_group_members WHERE group_id=$1 AND profile_id=$2',[group.id,viewer]);
  await denied('SELECT update_telegram_report_part_v1($1,$2,1,$3)',[personalRun.id,'personal-lease','inflight'],'REPORT_RECIPIENT_DENIED');
  await db.query("INSERT INTO email_recipient_group_members(group_id,profile_id) VALUES($1,$2)",[group.id,viewer]);
  await db.query("UPDATE profiles SET managed_cells=ARRAY['Corte CS'] WHERE id=$1",[viewer]);
  await denied('SELECT update_telegram_report_part_v1($1,$2,1,$3)',[personalRun.id,'personal-lease','inflight'],'REPORT_RECIPIENT_CELL_DENIED');
  await db.query("UPDATE profiles SET managed_cells=ARRAY['Corte LSM'] WHERE id=$1",[viewer]);
  const batch=await prepareTelegramBatch(client,{...(await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule])),cell_filter:[]},{id:A,name:'LSM'},{actor:admin,test:true});
  eq(batch.runs.length,2);
  eq(batch.runs.find(r=>r.report_snapshot.destination.id===privateDest).report_snapshot.filters.cells,['Corte LSM']);
  let privateCalls=0;
  const privateTransport=async (_url,init)=>{privateCalls++;const payload=JSON.parse(init.body);return new Response(JSON.stringify({ok:true,result:{message_id:3000+privateCalls,chat:{id:Number(payload.chat_id)}}}),{status:200});};
  const deliveredBatch=await deliverTelegramBatch(client,batch.parent,{actor:admin,manual:true,transport:privateTransport});
  eq(deliveredBatch.status,'sent');eq(privateCalls,2);
  eq((await deliverTelegramBatch(client,batch.parent,{actor:admin,manual:true,transport:privateTransport})).status,'sent');eq(privateCalls,2);
  const repeated=await prepareTelegramBatch(client,await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]),{id:A,name:'LSM'},{actor:admin,test:true});
  eq((await deliverTelegramBatch(client,repeated.parent,{actor:admin,manual:true,transport:privateTransport})).status,'sent');eq(privateCalls,2);
  await db.query("UPDATE report_schedule_runs SET status='failed',last_error='TELEGRAM_REJECTED' WHERE id=$1",[batch.runs[0].id]);
  const failedDuplicate=await prepareTelegramBatch(client,await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]),{id:A,name:'LSM'},{actor:admin,test:true});
  eq((await deliverTelegramBatch(client,failedDuplicate.parent,{actor:admin,manual:true,transport:privateTransport})).success,false);eq(privateCalls,2);
  const newTest=await prepareTelegramBatch(client,await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]),{id:A,name:'LSM'},{actor:admin,test:true,attemptKey:'explicit-new-test'});
  eq((await deliverTelegramBatch(client,newTest.parent,{actor:admin,manual:true,transport:privateTransport})).status,'sent');eq(privateCalls,4);
  await db.query("UPDATE report_schedules SET period_mode='last_productive_day' WHERE id=$1",[personalSchedule]);
  // Both channels may be due for the same person and instant. Pausing one
  // and rotating the Telegram bot must never disable the e-mail schedule.
  await db.query('UPDATE report_schedules SET enabled=true,next_run_at=now()-interval \'1 minute\' WHERE id=$1',[emailDraft.id]);
  await db.query("UPDATE report_schedules SET next_run_at=now()-interval '1 minute' WHERE id=$1",[personalSchedule]);
  const cronClaims=(await db.query("SELECT * FROM claim_due_report_schedules('productive-cron-fixture')")).rows;
  const cronClaim=cronClaims.find(c=>c.schedule_id===personalSchedule);
  eq(Boolean(cronClaim),true);
  const emailClaim=cronClaims.find(c=>c.schedule_id===emailDraft.id);
  eq(Boolean(emailClaim),true);
  eq((await one('SELECT channel FROM report_schedule_runs WHERE id=$1',[emailClaim.run_id])).channel,'email');
  await db.query('UPDATE report_schedules SET enabled=false WHERE id=$1',[emailDraft.id]);
  eq((await one('SELECT enabled FROM report_schedules WHERE id=$1',[personalSchedule])).enabled,true);
  await db.query('UPDATE report_schedules SET enabled=true WHERE id=$1',[emailDraft.id]);
  await db.query('UPDATE report_schedules SET enabled=false WHERE id=$1',[personalSchedule]);
  eq((await one('SELECT enabled FROM report_schedules WHERE id=$1',[emailDraft.id])).enabled,true);
  await db.query('UPDATE report_schedules SET enabled=true WHERE id=$1',[personalSchedule]);
  eq((await one('SELECT period_start,period_end FROM report_schedule_runs WHERE id=$1',[cronClaim.run_id])),{period_start:null,period_end:null});
  const lastSchedule=await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]);
  const canonicalData={entries:[{id:'fixture-valid',date:'2026-01-02',cell:'Corte LSM',shift:'1º Turno',metric_unit:'pieces',produced:70,approval_status:'valid'}],
   goals:[{id:'fixture-goal',date:'2026-01-02',cell_name:'Corte LSM',shift:'1º Turno',metric_unit:'pieces',target:100}],calendar:[],cells:[{name:'Corte LSM',active:true}]};
  // Reproduce production: a previously sent, frozen KPI message has the same
  // date, recipient and filters as the validated manual production message.
  const legacyPeriod=resolveReportPeriod({...lastSchedule,cell_filter:['Corte LSM']},new Date(),{date:'2026-01-02'});
  const legacyId=crypto.randomUUID();
  const legacyIdentity={sector:A,type:lastSchedule.report_type,period:{date:legacyPeriod.date,start:legacyPeriod.start,end:legacyPeriod.end,shifts:legacyPeriod.shifts,cells:legacyPeriod.cells},channel:'telegram',destination:{id:privateDest,chat:'12345',topic:null,botVersion:2},revision:1,test:false};
  const legacyKey=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(legacyIdentity)))),byte=>byte.toString(16).padStart(2,'0')).join('');
  const legacySnapshot={...buildReportSnapshot(canonicalData,legacyPeriod,{id:A,name:'LSM',active:true},{reportId:legacyId}),destination:{id:privateDest,name:'Legacy recipient',chat_id:'12345',thread_id:null,token_version:2}};
  await db.query("INSERT INTO public.report_schedule_runs(id,schedule_id,channel,trigger_source,status,idempotency_key,telegram_business_key,period_start,period_end,report_snapshot) VALUES($1,$2,'telegram','scheduled','sent','legacy-message-format-fixture',$3,$4,$5,$6)",[legacyId,personalSchedule,legacyKey,legacyPeriod.start,legacyPeriod.end,legacySnapshot]);
  const legacyBefore=await one('SELECT * FROM report_schedule_runs WHERE id=$1',[legacyId]);
  const manualSource={id:'manual-fixture',revision:1,report:{date:'2026-01-02',supervisors:{'1º Turno':'Supervisor de teste'},rows:[{key:'fixture-machine',label:'Máquina de teste',section:'Seccionadora',kind:'production',unit:'pieces',cellAliases:['Corte LSM'],values:{'1º Turno':'60'},total:'60'}]}};
  const cronBatch=await prepareTelegramBatch(client,lastSchedule,{id:A,name:'LSM',active:true},{runId:cronClaim.run_id,override:{date:'2026-01-02'},canonicalData,manualSource});
  eq(cronBatch.runs.some(r=>r.id===legacyId),false);
  eq(cronBatch.runs.every(r=>r.report_snapshot.messageFormat===MANUAL_DELIVERY_VERSION && r.report_snapshot.manualMessageText.includes('Máquina de teste')),true);
  eq(await one('SELECT * FROM report_schedule_runs WHERE id=$1',[legacyId]),legacyBefore);
  // Explicit recovery must preserve an existing occurrence's identity, even
  // when its snapshot predates message-format versioning.
  const resumedLegacy=await prepareTelegramReport(client,{...lastSchedule,telegram_destination_id:privateDest},{id:A,name:'LSM',active:true},{actor:admin,runId:legacyId,override:{date:'2026-01-02',cells:['Corte LSM']},canonicalData,manualSource});
  eq(resumedLegacy.run.id,legacyId);
  eq(resumedLegacy.run.telegram_business_key,legacyKey);
  eq(await one('SELECT * FROM report_schedule_runs WHERE id=$1',[legacyId]),legacyBefore);
  await assert.rejects(()=>prepareTelegramReport(client,{...lastSchedule,telegram_destination_id:privateAdmin},{id:A,name:'LSM',active:true},{actor:admin,runId:legacyId,override:{date:'2026-01-02',cells:['Corte LSM']},canonicalData,manualSource}),/REPORT_OCCURRENCE_IMMUTABLE/);checks++;
  eq((await one('SELECT channel FROM report_schedule_runs WHERE id=$1',[cronClaim.run_id])).channel,'telegram');
  eq(cronBatch.runs.every(r=>r.report_snapshot.productiveDate==='2026-01-02'),true);
  const lastBatch=await prepareTelegramBatch(client,lastSchedule,{id:A,name:'LSM',active:true},{actor:admin,override:{date:'2026-01-02'},canonicalData,manualSource});
  // Manual previews keep productive-period deduplication. A due automatic
  // occurrence must not inherit a manual or earlier scheduled delivery.
  eq(lastBatch.runs.some(r=>cronBatch.runs.some(c=>c.id===r.id)),false);
  const dueAgain=await prepareTelegramBatch(client,lastSchedule,{id:A,name:'LSM',active:true},{runId:cronClaim.run_id,canonicalData,manualSource});
  eq(dueAgain.runs.map(r=>r.id).sort(),cronBatch.runs.map(r=>r.id).sort());
  const laterDue=new Date(Date.parse(cronBatch.parent.scheduled_for)+86400000).toISOString();
  const laterClaim=(await one("INSERT INTO public.report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,scheduled_for) VALUES($1,'telegram','scheduled','processing','later-daily-occurrence',$2) RETURNING id",[personalSchedule,laterDue])).id;
  const laterBatch=await prepareTelegramBatch(client,lastSchedule,{id:A,name:'LSM',active:true},{runId:laterClaim,override:{date:'2026-01-02'},canonicalData,manualSource});
  eq(laterBatch.runs.some(r=>cronBatch.runs.some(c=>c.id===r.id)),false);
  eq(laterBatch.runs.every(r=>r.report_snapshot.scheduledOccurrence.scheduledFor===laterDue),true);
  let dailyCalls=0;const dailyTransport=async(_url,init)=>{dailyCalls++;const payload=JSON.parse(init.body);return new Response(JSON.stringify({ok:true,result:{message_id:9000+dailyCalls,chat:{id:Number(payload.chat_id)}}}),{status:200});};
  eq((await deliverTelegramBatch(client,cronBatch.parent,{transport:dailyTransport})).status,'sent');
  const firstDailyCalls=dailyCalls;eq(firstDailyCalls>0,true);
  eq((await deliverTelegramBatch(client,cronBatch.parent,{transport:dailyTransport})).status,'sent');eq(dailyCalls,firstDailyCalls);
  eq((await deliverTelegramBatch(client,laterBatch.parent,{transport:dailyTransport})).status,'sent');eq(dailyCalls>firstDailyCalls,true);
  const secondDailyCalls=dailyCalls;
  eq((await deliverTelegramBatch(client,laterBatch.parent,{transport:dailyTransport})).status,'sent');eq(dailyCalls,secondDailyCalls);
  eq(lastBatch.runs.length,2);eq(lastBatch.runs.every(r=>r.report_snapshot.productiveDate==='2026-01-02'),true);
  const resumedBatch=await prepareTelegramBatch(client,lastSchedule,{id:A,name:'LSM',active:true},{actor:admin,runId:lastBatch.parent.id,override:{date:'2026-01-05'},canonicalData});
  eq(resumedBatch.runs.every(r=>r.report_snapshot.productiveDate==='2026-01-02'),true);
  await denied("UPDATE report_schedule_runs SET period_start='2026-01-05T03:00:00Z' WHERE id=$1",[lastBatch.parent.id],'REPORT_SNAPSHOT_IMMUTABLE');
  // The page selects every shift/cell; this schedule permits only one shift
  // and cell. Reproduce the 422, then prepare the narrowed frozen distribution.
  await db.query("UPDATE report_schedules SET shift_filter=ARRAY['1º Turno'],cell_filter=ARRAY['Corte LSM'] WHERE id=$1",[personalSchedule]);
  const narrow=await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]);
  const selected={date:'2026-01-04',shifts:['1º Turno','2º Turno','3º Turno'],cells:['Corte LSM','Bordo LSM']};
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,resolveReportPeriod(narrow,new Date(),selected),admin],'REPORT_PERIOD_SCOPE_INVALID');
  const narrowedBatch=await prepareTelegramBatch(client,narrow,{id:A,name:'LSM',active:true},{actor:admin,override:constrainReportPreview(narrow,selected),canonicalData,manualSource:null});
  eq(narrowedBatch.parent.distribution_snapshot.period.shifts,['1º Turno']);
  eq(narrowedBatch.parent.distribution_snapshot.period.cells,['Corte LSM']);
  eq(narrowedBatch.runs.every(r=>r.report_snapshot.filters.shifts.length===1 && r.report_snapshot.filters.shifts[0]==='1º Turno'),true);
  // Restore the fixture's schedule before testing its overnight closure.
  await db.query('UPDATE report_schedules SET shift_filter=$1,cell_filter=$2 WHERE id=$3',[lastSchedule.shift_filter,lastSchedule.cell_filter,personalSchedule]);
  // The generic claim still supplies a default24h range. v2 must freeze the
  // canonical overnight interval before it freezes recipients or snapshots.
  await db.query("UPDATE report_schedules SET period_mode='closed_shift',shift_filter=ARRAY['3º Turno'],filter_snapshot=$1 WHERE id=$2",[{shift_window:{start:'22:00',end:'06:00'}},personalSchedule]);
  const closedSchedule=await one('SELECT * FROM report_schedules WHERE id=$1',[personalSchedule]);
  const defaultClaim=(await one("INSERT INTO report_schedule_runs(schedule_id,channel,trigger_source,status,idempotency_key,scheduled_for,period_start,period_end) VALUES($1,'telegram','scheduled','processing','fixture-closed-shift-claim',now(),now()-interval '1 day',now()) RETURNING id",[personalSchedule])).id;
  const closedData={...canonicalData,entries:[
    {id:'inside-offline',date:'2026-01-03',cell:'Corte LSM',shift:'3º Turno',metric_unit:'pieces',produced:7,approval_status:'valid',report_captured_at:'2026-01-03T02:00:00Z',created_at:'2026-01-03T12:00:00Z'},
    {id:'after-end',date:'2026-01-03',cell:'Corte LSM',shift:'3º Turno',metric_unit:'pieces',produced:999,approval_status:'valid',report_captured_at:'2026-01-03T09:00:00Z',created_at:'2026-01-03T08:00:00Z'},
  ]};
  const closedBatch=await prepareTelegramBatch(client,closedSchedule,{id:A,name:'LSM',active:true},{runId:defaultClaim,override:{date:'2026-01-02'},canonicalData:closedData});
  const expectedStart='2026-01-03T01:00:00Z',expectedEnd='2026-01-03T09:00:00Z';
  eq(Date.parse(closedBatch.parent.period_start),Date.parse(expectedStart));eq(Date.parse(closedBatch.parent.period_end),Date.parse(expectedEnd));
  eq(closedBatch.parent.distribution_snapshot.period.date,'2026-01-02');
  eq(closedBatch.runs.every(r=>Date.parse(r.period_start)===Date.parse(expectedStart)&&Date.parse(r.period_end)===Date.parse(expectedEnd)),true);
  eq(closedBatch.runs.every(r=>r.report_snapshot.period.date==='2026-01-02'&&r.report_snapshot.filters.shifts[0]==='3º Turno'),true);
  eq(closedBatch.runs.every(r=>r.report_snapshot.summary.totalsByUnit.find(u=>u.metric_unit==='pieces').realized===7),true);
  eq(closedBatch.runs.every(r=>r.report_snapshot.calculationVersion==='goal-summary-v2-closed-shift-time'),true);
  const frozenClosed=closedBatch.runs.map(r=>JSON.stringify(r.report_snapshot));
  const replayClosed=await prepareTelegramBatch(client,closedSchedule,{id:A,name:'LSM',active:true},{runId:defaultClaim,override:{date:'2026-01-05'},canonicalData:{...closedData,entries:[]}});
  eq(replayClosed.runs.map(r=>JSON.stringify(r.report_snapshot)),frozenClosed);
  await denied("UPDATE report_schedule_runs SET period_end=period_end+interval '1 minute' WHERE id=$1",[defaultClaim],'REPORT_SNAPSHOT_IMMUTABLE');
  const frozenPeriod=closedBatch.parent.distribution_snapshot.period;
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,{...frozenPeriod,end:'2026-01-03T10:00:00Z'},admin],'REPORT_PERIOD_INVALID');
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,{...frozenPeriod,timezone:'UTC'},admin],'REPORT_PERIOD_INVALID');
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,{...frozenPeriod,shifts:['wrong']},admin],'REPORT_PERIOD_SCOPE_INVALID');
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,{...frozenPeriod,date:'2099-01-02',from:'2099-01-02',to:'2099-01-02',start:'2099-01-03T01:00:00Z',end:'2099-01-03T09:00:00Z'},admin],'REPORT_PERIOD_NOT_CLOSED');
  // Simulate another calculation winning the snapshot UPDATE and inserting
  // its delivery first. Reload that exact winner, tolerate23505, never overwrite.
  snapshotRaceHook=async plan=>{
    const runId=plan.values[0],winner={...plan.update.report_snapshot,testText:'Frozen concurrent winner',raceWinner:true};
    await db.query('UPDATE report_schedule_runs SET report_snapshot=$1,period_start=$2,period_end=$3 WHERE id=$4',[winner,winner.period.start,winner.period.end,runId]);
    await db.query("INSERT INTO report_deliveries(run_id,schedule_id,channel,destination_snapshot,telegram_parts,status,provider) VALUES($1,$2,'telegram',$3,$4,'queued','telegram')",[runId,personalSchedule,winner.destination,JSON.stringify([{index:0,text:winner.testText,state:'pending',attempts:0}])]);
  };
  const raceBatch=await prepareTelegramBatch(client,closedSchedule,{id:A,name:'LSM',active:true},{actor:admin,test:true,attemptKey:'snapshot-race'});
  const raceWinner=raceBatch.runs.find(r=>r.report_snapshot.raceWinner);
  eq(Boolean(raceWinner),true);eq(raceWinner.report_snapshot.testText,'Frozen concurrent winner');
  eq((await one('SELECT count(*)::int AS n FROM report_deliveries WHERE run_id=$1',[raceWinner.id])).n,1);
  eq((await one('SELECT telegram_parts FROM report_deliveries WHERE run_id=$1',[raceWinner.id])).telegram_parts[0].text,'Frozen concurrent winner');
  await assert.rejects(prepareTelegramBatch(client,closedSchedule,{id:A,name:'LSM',active:true},{actor:admin,runId:raceBatch.parent.id,test:false}),/REPORT_OCCURRENCE_IMMUTABLE/);checks++;
  // Keep legacy APIs and subsequent daily test scenarios unchanged.
  await db.query("UPDATE report_schedules SET period_mode='last_productive_day',shift_filter=ARRAY['1º Turno'],filter_snapshot='{}'::jsonb WHERE id=$1",[personalSchedule]);
  await db.query('SELECT report_contact_v1($1,$2,$3,$4,NULL,true)',[admin,viewer,A,'+5511777777777']);
  eq((await one('SELECT link_verified_at,active FROM telegram_destinations WHERE id=$1',[privateDest])),{link_verified_at:null,active:false});
  await scope(A,'authenticated',admin);
  await denied('SELECT telegram_webhook_config_v1()',[],'permission denied');
  await denied('SELECT prepare_telegram_distribution_v1($1,$2)',[personalSchedule,admin],'permission denied');
  await denied('SELECT prepare_telegram_distribution_v2($1,$2,$3)',[personalSchedule,frozenPeriod,admin],'permission denied');
  await scope(A);
  // External phones are distribution identities, never Auth/profile accounts.
  const profileCount=(await one('SELECT count(*)::int AS n FROM profiles')).n;
  const external=(await one('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true) AS contact',[admin,A,'Synthetic external','+5511666666666',['Corte LSM']])).contact;
  eq((await one('SELECT count(*)::int AS n FROM profiles')).n,profileCount);
  await denied('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true)',[admin,A,'Outside cells','+5511555555555',['Corte CS']],'REPORT_RECIPIENT_CELL_DENIED');
  await denied('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true)',[admin,A,'Same phone',external.report_phone,['Corte LSM']],'REPORT_PHONE_ALREADY_REGISTERED');
  await denied('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true)',[viewer,A,'Unprivileged','+5511555555555',['Corte LSM']],'REPORT_ACCESS_DENIED');
  const externalGroup=(await one('SELECT save_report_distribution_group_v1($1,$2,$3,$4,$5) AS result',[admin,A,'External group','',JSON.stringify([{contact_id:external.id},{profile_id:admin}])])).result;
  await scope(B);
  await denied('SELECT save_report_distribution_group_v1($1,$2,$3,$4,$5)',[admin,B,'Wrong sector','',JSON.stringify([{contact_id:external.id}])],'REPORT_RECIPIENT_DENIED');
  await scope(B,'authenticated',admin);
  eq((await one('SELECT count(*)::int AS n FROM report_contacts')).n,0);
  await denied('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true)',[admin,B,'Forbidden direct call','+5511555555555',['Corte CS']],'permission denied');
  await scope(A,'authenticated',admin);
  eq((await one('SELECT count(*)::int AS n FROM report_contacts')).n,1);
  await denied("INSERT INTO report_contacts(sector_id,name,report_phone,managed_cells,created_by) VALUES($1,'Forbidden direct write','+5511444444444',$2,$3)",[A,['Corte LSM'],admin],'permission denied');
  await scope(A);
  const externalSchedule=(await one("INSERT INTO report_schedules(name,channel,format,report_type,frequency,recipient_contact_ids,recipient_group_ids,created_by,enabled) VALUES('External direct and group','telegram','text','daily_production','daily',ARRAY[$1::uuid],ARRAY[$2::uuid],$3,false) RETURNING id",[external.id,externalGroup.id,admin])).id;
  eq((await one('SELECT report_distribution_targets_v1($1) AS result',[externalSchedule])).result.filter(t=>t.contact_id===external.id).length,1);
  await denied('UPDATE report_schedules SET enabled=true WHERE id=$1',[externalSchedule],'TELEGRAM_RECIPIENT_NOT_READY');
  await db.query('SELECT telegram_contact_link_create_v1($1,$2,$3,$4)',[admin,external.id,A,'c'.repeat(64)]);
  await scope(null);
  eq((await one('SELECT telegram_link_receive_v1($1,$2,$3) AS result',['c'.repeat(64),'55555','55555'])).result.contactRequired,true);
  await denied('SELECT telegram_link_receive_v1(NULL,$1,$2,$3)',['55555','55555','+5511555555555'],'REPORT_PHONE_MISMATCH');
  eq((await one('SELECT telegram_link_receive_v1(NULL,$1,$2,$3) AS result',['55555','55555',external.report_phone])).result.linked,true);
  await denied('SELECT telegram_link_receive_v1($1,$2,$3)',['c'.repeat(64),'55555','55555'],'TELEGRAM_LINK_EXPIRED');
  await scope(A);
  const externalDest=(await one('SELECT id FROM telegram_destinations WHERE contact_id=$1',[external.id])).id;
  const externalBatch=await prepareTelegramBatch(client,await one('SELECT * FROM report_schedules WHERE id=$1',[externalSchedule]),{id:A,name:'LSM'},{actor:admin,test:true,attemptKey:'external-test'});
  eq(externalBatch.runs.length,2);
  eq(externalBatch.runs.find(r=>r.report_snapshot.destination.id===externalDest).report_snapshot.filters.cells,['Corte LSM']);
  let externalCalls=0;
  eq((await deliverTelegramBatch(client,externalBatch.parent,{actor:admin,manual:true,transport:async(_url,init)=>{externalCalls++;return new Response(JSON.stringify({ok:true,result:{message_id:9000+externalCalls,chat:{id:JSON.parse(init.body).chat_id}}}),{status:200});}})).status,'sent');
  eq(externalCalls,2);
  eq((await one('SELECT contact_id FROM report_deliveries WHERE run_id=$1',[externalBatch.runs.find(r=>r.report_snapshot.destination.id===externalDest).id])).contact_id,external.id);
  await db.query('UPDATE telegram_destinations SET active=true WHERE id=$1',[externalDest]);
  await db.query('UPDATE report_schedules SET enabled=true WHERE id=$1',[externalSchedule]);checks++;
  const externalMutationBatch=await prepareTelegramBatch(client,await one('SELECT * FROM report_schedules WHERE id=$1',[externalSchedule]),{id:A,name:'LSM'},{actor:admin,test:true,attemptKey:'external-phone-mutation'});
  await db.query('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true,$6)',[admin,A,'Synthetic external changed','+5511333333333',['Corte LSM'],external.id]);
  eq((await one('SELECT active,link_verified_at FROM telegram_destinations WHERE id=$1',[externalDest])),{active:false,link_verified_at:null});
  eq((await deliverTelegramBatch(client,externalMutationBatch.parent,{actor:admin,manual:true,transport:async()=>{throw new Error('Changed phone must not receive');}})).success,false);
  await scope(B);
  await denied("INSERT INTO report_schedules(name,report_type,recipient_contact_ids,enabled) VALUES('Cross-sector email','daily_production',ARRAY[$1::uuid],false)",[external.id],'REPORT_RECIPIENT_DENIED');
  await scope(A);
  await scope(A,'service_role');
  eq((await one('SELECT count(*)::int AS n FROM public.ws_data_report_contacts')).n,1);
  await scope(B,'service_role');eq((await one('SELECT count(*)::int AS n FROM public.ws_data_report_contacts')).n,0);
  await scope(A,'authenticated',admin);await denied('SELECT * FROM public.ws_data_report_contacts',[],'permission denied');
  await scope(A);await db.query("UPDATE profiles SET role='manager',managed_cells='{}',cell='Corte CS' WHERE id=$1",[viewer]);
  await denied('SELECT report_external_contact_v1($1,$2,$3,$4,NULL,$5,true)',[viewer,A,'Outside creator cell','+5511222222222',['Corte LSM']],'REPORT_RECIPIENT_CELL_DENIED');
  await db.query("UPDATE profiles SET role='operator',managed_cells=ARRAY['Corte LSM'],cell=NULL WHERE id=$1",[viewer]);
  await scope(A,'authenticated',admin);
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:null}],'permission denied');
  await denied('UPDATE profiles SET report_phone=$1 WHERE id=$2',['+5511222222222',viewer],'SERVICE_ROLE_REQUIRED');
  await scope(A);
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[viewer,A,viewer,{report_phone:null}],'REPORT_ACCESS_DENIED');
  await scope(B);
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,B,viewer,{report_phone:null}],'PROFILE_NOT_IN_SELECTED_SECTOR');
  await scope(null);
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:null}],'WORKSPACE_ACCESS_DENIED');
  await scope(A);
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:'11999999999'}],'REPORT_PHONE_INVALID');
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:null,id:admin}],'PROFILE_FIELDS_INVALID');
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,admin,{report_phone:null,role:'viewer'}],'SELF_ROLE_CHANGE_DENIED');
  const editedProfile=(await one('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4) result',[admin,A,viewer,{name:'Edited phone fixture',report_phone:'+5511222222222'}])).result;
  eq(editedProfile.report_phone,'+5511222222222');
  eq((await one('SELECT active,link_verified_at FROM telegram_destinations WHERE id=$1',[privateDest])),{active:false,link_verified_at:null});
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{name:'Must roll back',report_phone:'+5511333333333'}],'REPORT_PHONE_ALREADY_REGISTERED');
  eq((await one('SELECT name,report_phone FROM profiles WHERE id=$1',[viewer])),{name:'Edited phone fixture',report_phone:'+5511222222222'});
  await denied('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:'+5511222222222',managed_cells:['Corte CS']}],'REPORT_RECIPIENT_CELL_DENIED');
  await db.query('UPDATE telegram_destinations SET active=true,link_verified_at=now(),tested_at=now(),verified_at=now() WHERE id=$1',[privateDest]);
  await db.query('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4)',[admin,A,viewer,{report_phone:'+5511222222222'}]);
  eq((await one('SELECT active FROM telegram_destinations WHERE id=$1',[privateDest])).active,true);
  eq((await one('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4) result',[admin,A,viewer,{report_phone:null}])).result.report_phone,null);
  eq((await one('SELECT admin_edit_profile_contact_v1($1,$2,$3,$4) result',[admin,A,viewer,{report_phone:'+5511222222222',report_delivery_enabled:false}])).result.report_delivery_enabled,false);
  // Rotation pauses all sectors even when initiated from one workspace.
  await scope(B);
  await db.query('UPDATE telegram_destinations SET verified_at=now(),tested_at=now(),active=true,token_version=2 WHERE id=$1', [destB]);
  await db.query("INSERT INTO report_schedules(name,channel,telegram_destination_id,format,report_type,frequency,enabled,created_by) VALUES('CS','telegram',$1,'text','daily_production','daily',true,$2)", [destB, admin]);
  await scope(A); await db.query('SELECT telegram_transport_secret_v1($1,$2,$3)', ['123:' + 'y'.repeat(30), admin, A]);
  await scope(B); eq((await one("SELECT enabled FROM report_schedules WHERE name='CS'")).enabled, false);
  await scope(A);eq((await one('SELECT enabled FROM report_schedules WHERE id=$1',[emailDraft.id])).enabled,true);await scope(B);
  await db.query('UPDATE telegram_destinations SET token_version=3,active=true WHERE id=$1', [destB]);
  await db.query("UPDATE report_schedules SET enabled=true WHERE name='CS'");
  const historyBeforeRollback = await one('SELECT count(*)::int AS n FROM report_schedule_runs');
  await db.exec(await file('../../supabase/rollbacks/20261008161823_telegram_production_reports.sql'));
  eq((await one("SELECT count(*)::int AS n FROM report_schedules WHERE channel='telegram' AND enabled")).n, 0);
  eq((await one('SELECT count(*)::int AS n FROM telegram_destinations WHERE active')).n, 0);
  eq(await one('SELECT count(*)::int AS n FROM report_schedule_runs'), historyBeforeRollback);
  eq((await one('SELECT status,report_snapshot FROM report_schedule_runs WHERE id=$1', [run.id])), { status: 'sent', report_snapshot: snapshot });
  if (process.env.REPORT_PERIOD_METADATA_PATH) {
    const metadata=await one("SELECT jsonb_build_object('definition',pg_get_functiondef(oid),'md5',md5(pg_get_functiondef(oid)),'owner',pg_get_userbyid(proowner),'acl',proacl::text,'config',proconfig,'definer',prosecdef,'volatility',provolatile) AS evidence FROM pg_proc WHERE oid='public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)'::regprocedure");
    await writeFile(process.env.REPORT_PERIOD_METADATA_PATH,JSON.stringify(metadata,null,2)+'\n');
  }
  // The V2 migration can be reapplied only to its own body/permission contract.
  // Rollback removes only V2 and preserves every historical row and the V1 API.
  await db.exec('RESET ROLE');
  const periodMigration=await file('../../supabase/migrations/20261014191056_telegram_distribution_period_v2.sql');
  const periodRollback=await file('../../supabase/rollbacks/20261014191056_telegram_distribution_period_v2.sql');
  const periodSignature='public.prepare_telegram_distribution_v2(uuid,jsonb,uuid,uuid,boolean)';
  const periodDefinition=(await one('SELECT pg_get_functiondef($1::regprocedure) AS body',[periodSignature])).body;
  const preservedHistory=()=>one(`SELECT
   (SELECT md5(coalesce(jsonb_agg(to_jsonb(r) ORDER BY id)::text,'[]')) FROM public.report_schedule_runs r) AS runs,
   (SELECT md5(coalesce(jsonb_agg(to_jsonb(d) ORDER BY id)::text,'[]')) FROM public.report_deliveries d) AS deliveries,
   md5(pg_get_functiondef('public.prepare_telegram_distribution_v1(uuid,uuid,uuid,boolean)'::regprocedure)) AS v1`);
  const beforePeriodRollback=await preservedHistory();
  await db.exec(periodMigration);eq((await one('SELECT pg_get_functiondef($1::regprocedure) AS body',[periodSignature])).body,periodDefinition);
  await db.exec(`GRANT EXECUTE ON FUNCTION ${periodSignature} TO authenticated`);
  await assert.rejects(db.exec(periodMigration),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await assert.rejects(db.exec(periodRollback),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await db.exec(`REVOKE EXECUTE ON FUNCTION ${periodSignature} FROM authenticated`);
  await db.exec(`ALTER FUNCTION ${periodSignature} STABLE`);
  await assert.rejects(db.exec(periodMigration),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await assert.rejects(db.exec(periodRollback),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await db.exec(`ALTER FUNCTION ${periodSignature} VOLATILE`);
  await db.exec(periodDefinition.replace('PERFORM private.telegram_service_guard();','PERFORM private.telegram_service_guard(); PERFORM 1;'));
  await assert.rejects(db.exec(periodMigration),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await assert.rejects(db.exec(periodRollback),/REPORT_PERIOD_V2_FUNCTION_DRIFT/);checks++;
  await db.exec(periodDefinition);
  await db.exec(periodRollback);eq((await one('SELECT to_regprocedure($1) AS identity',[periodSignature])).identity,null);
  eq(await preservedHistory(),beforePeriodRollback);
  await db.exec(periodRollback);checks++;
  await db.exec(periodMigration);eq((await one('SELECT pg_get_functiondef($1::regprocedure) AS body',[periodSignature])).body,periodDefinition);
  eq(await preservedHistory(),beforePeriodRollback);
  if(globalThis.__REPORT_AFTER_DATABASE_TESTS) await globalThis.__REPORT_AFTER_DATABASE_TESTS(db,{A,B,admin,viewer,scope,client});
  console.log(JSON.stringify({ status: 'passed', checks, sector_isolation: true, immutable_snapshot: true, duplicate_send_blocked: true, multipart_persisted: true, unknown_not_retried: true, history_survives_schedule_deletion: true }));
} catch (e) { console.error('Telegram database test failed:', e.message, e.where, e.detail); process.exitCode = 1; }
finally { await db.close(); }

