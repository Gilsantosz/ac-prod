import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');
let checks = 0;
globalThis.__HR_AFTER_DATABASE_TESTS = async (db, { uid, lsm, cs, rh, tech }) => {
 const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
 const check = (value, label) => { assert.ok(value, label); checks++; };
 const scope = async (sector, actor) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [actor, JSON.stringify({'x-client-info':`acprod-workspace/1/${sector}`})]);
  await db.exec('SET ROLE authenticated');
 };
 const snapshot = async () => scalar("SELECT public.get_hr_workspace_v1('2026-10-19','2026-10-24')");
 await db.exec(`RESET ROLE;
 UPDATE public.profiles SET active=true,permissions='{"manage_hr_records":true,"view_people_capacity":true}' WHERE id='${rh}';
 UPDATE public.profiles SET permissions='{"view_people_capacity":true}' WHERE id='${tech}';
 ALTER TABLE public.operators ADD COLUMN primary_cell_id uuid, ADD COLUMN shift text;
 ALTER TABLE public.hr_employees ADD COLUMN source_details jsonb DEFAULT '{}';
 ALTER TABLE public.hr_vacation_requests ADD COLUMN control_confirmed boolean DEFAULT false;
 CREATE FUNCTION private.hr_planning_controls_ready() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
 CREATE TABLE private.manual_daily_reports(id uuid DEFAULT gen_random_uuid(),sector_id uuid,productive_date date,body jsonb);
 CREATE TABLE private.manual_daily_report_absences(id uuid PRIMARY KEY,sector_id uuid,started_on date,ended_on date,body jsonb,revision integer DEFAULT 1);
 `);
 // Exact live workspace body and its existing control wrapper; all records and
 // identities remain the native HR fixture's synthetic records.
 await db.exec((await read('./workspace-before.sql')) + ';' + (await read('./control-before.sql')) + ';');
 const controlMigration=await read('../../supabase/migrations/20261023162527_people_control_workspace.sql');
 const getterStart=controlMigration.indexOf('create function public.get_people_control_workspace_v1');
 const getterGrant='grant execute on function public.get_people_control_workspace_v1(date,date) to authenticated;';
 await db.exec(controlMigration.slice(getterStart,controlMigration.indexOf(getterGrant,getterStart)+getterGrant.length));
 check(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.hr_workspace_snapshot(date,date)'::regprocedure") === '3bcef553e8cb35068bb015307e473e0e', 'live baseline reproduced');
 const migration = await read('../../supabase/migrations/20261024234826_manual_report_people_absences.sql');
 const employee = await scalar("SELECT id FROM public.hr_employees WHERE operator_id=$1", [uid(13)]);
 check(!!employee, 'real schema operator link exists');
 const originalHRCount = await scalar('SELECT count(*)::int FROM public.hr_absences');
 const facts = [
  { id: uid(9001), type: 'falta', employee_id: employee, name: 'Linked synthetic' },
  { id: uid(9002), type: 'parcial', operator_id: uid(13), name: 'Operator synthetic', hours: '2' },
  { id: uid(9003), type: 'afastamento', name: 'Unlinked synthetic', ended_on: null },
  { id: uid(9004), type: 'falta', name: 'Removed synthetic' },
  { id: uid(9005), type: 'falta', name: 'Foreign synthetic', sector: cs },
  { id: uid(9006), type: 'falta', name: 'Restricted synthetic', employee_id: employee, cell_name: 'Reserved' },
 ];
 for (const fact of facts) {
  await db.query('INSERT INTO private.manual_daily_report_absences(id,sector_id,started_on,ended_on,body) VALUES($1,$2,$3,$4,$5)', [fact.id, fact.sector || lsm, '2026-10-20', fact.ended_on === null ? null : '2026-10-21', JSON.stringify({shift:'1º Turno',cell_name:'Corte',reason:'PRIVATE_MEDICAL_TEXT_NEVER_EXPOSE',...fact})]);
 }
 await db.query("INSERT INTO private.manual_daily_reports(sector_id,productive_date,body) VALUES($1,'2026-10-20',$2),($1,'2026-10-21',$3),($4,'2026-10-20',$5)", [lsm, JSON.stringify({absences: facts.filter(x => !x.sector && x.id !== uid(9004)).map(x=>({id:x.id}))}), JSON.stringify({absences:[{id:uid(9003)}]}), cs, JSON.stringify({absences:[{id:uid(9005)}]})]);
 await scope(lsm, rh);
 check(!(await snapshot()).absences.some(x => x.source === 'manual_daily_report'), 'red regression: saved manual facts absent before fix');
 await db.exec('RESET ROLE');
 await db.exec(migration);
 for (const role of ['anon','authenticated','service_role']) check(!await scalar(`SELECT has_function_privilege('${role}','private.manual_report_people_absences(uuid,date,date,uuid[],boolean)','EXECUTE')`), `${role} cannot supply arbitrary scope/HR permission`);
 await scope(lsm, rh);
 const result = await snapshot(), manual = result.absences.filter(x => x.source === 'manual_daily_report');
 check(manual.length === 4, 'history visible, orphan and foreign report excluded, repeated leave deduplicated');
 check(manual.find(x=>x.id===uid(9001)).employee_id===employee, 'explicit employee mapped');
 check(manual.find(x=>x.id===uid(9002)).employee_id===employee, 'operator ID mapped uniquely');
 check(manual.find(x=>x.id===uid(9002)).type==='falta_parcial' && manual.find(x=>x.id===uid(9002)).reported_hours===2, 'partial hours preserved, clock time not invented');
 check(manual.find(x=>x.id===uid(9003)).employee_id===null && manual.find(x=>x.id===uid(9003)).identity_status==='pending', 'unlinked person not guessed');
 check(manual.find(x=>x.id===uid(9003)).source_edit_date==='2026-10-21' && manual.find(x=>x.id===uid(9003)).ends_at===null, 'one open leave and latest source editable');
 check(!JSON.stringify(result).includes('PRIVATE_MEDICAL_TEXT'), 'medical text not projected, even to HR listing');
 const control = await scalar("SELECT public.get_people_control_workspace_v1('2026-10-19','2026-10-24')");
 check(control.absences.filter(x=>x.source==='manual_daily_report').length===4, 'light control RPC includes manual history');
 // A viewer with the existing capacity permission and no HR management rights.
 await db.exec('RESET ROLE');
 await db.query("UPDATE public.operators SET primary_cell_id=$1 WHERE id=$2", [uid(10), uid(13)]);
 await scope(lsm, uid(5));
 const operational = (await snapshot()).absences.filter(x=>x.source==='manual_daily_report');
 check(operational.length===2 && operational.every(x=>x.type==='ausencia'), 'operational list redacts categories and omits unlinked/restricted facts');
 await scope(lsm, tech);
 check((await snapshot()).absences.filter(x=>x.source==='manual_daily_report').every(x=>x.type==='ausencia'), 'admin role alone cannot expose categories or pending identities');
 await db.exec('RESET ROLE');
 await db.query("UPDATE public.profiles SET permissions='{" + '"view_people_capacity":false' + "}' WHERE id=$1", [tech]);
 await scope(lsm,tech);
 check((await snapshot()).absences.length===0, 'configuration-only admin does not receive attendance data');
 await scope(cs, rh);
 check((await snapshot()).absences.filter(x=>x.source==='manual_daily_report').length===1, 'other sector scoped to its own report');
 await db.exec('RESET ROLE');
 check(await scalar('SELECT count(*)::int FROM public.hr_absences')===originalHRCount, 'no duplicated writable HR records');
 // Source correction/removal is reflected without a separate delete/sync job.
 await db.query("UPDATE private.manual_daily_report_absences SET ended_on='2026-10-22',revision=2 WHERE id=$1", [uid(9003)]);
 await scope(lsm, rh);
 check((await snapshot()).absences.find(x=>x.id===uid(9003)).status==='closed', 'canonical leave closure visible through historical report');
 await db.exec('RESET ROLE');
 await db.query("UPDATE private.manual_daily_reports SET body=jsonb_set(body,'{absences}',(SELECT jsonb_agg(x) FROM jsonb_array_elements(body->'absences') x WHERE x->>'id'<>$1)) WHERE sector_id=$2 AND productive_date='2026-10-20'", [uid(9001),lsm]);
 await scope(lsm,rh);
 check(!(await snapshot()).absences.some(x=>x.id===uid(9001)), 'removed report fact disappears without destroying history');
 await db.exec('RESET ROLE');
 await assert.rejects(()=>db.exec(migration),/already exists|SOURCE_DRIFT/); checks++;
 await db.exec('ROLLBACK');
 const beforeRollback=await scalar("SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM private.manual_daily_report_absences a");
 await db.exec(await read('../../supabase/rollbacks/20261024234826_manual_report_people_absences.sql'));
 check(await scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.hr_workspace_snapshot(date,date)'::regprocedure")==='3bcef553e8cb35068bb015307e473e0e','rollback restores exact previous workspace');
 assert.deepEqual(await scalar("SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM private.manual_daily_report_absences a"),beforeRollback); checks++;
 await db.exec(migration);
 console.log(`MANUAL_REPORT_PEOPLE_ABSENCES_OK ${checks} checks; exact live workspace; synthetic records only`);
};
await import('../hr/database.mjs');
