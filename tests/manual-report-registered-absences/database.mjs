import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { absenceDetailsChecks } from './details.mjs';
const read = path => readFile(new URL(path, import.meta.url), 'utf8');

// Reuse the full native HR + supervision + report fixture, never a remote DB.
globalThis.__PEOPLE_AFTER_OPERATIONAL_TESTS = async (db, { uid, lsm, cs, rh, pa }) => {
  let checks = 0;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (actor = rh, sector = lsm) => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [actor, JSON.stringify({'x-client-info':`acprod-workspace/1/${sector}`})]);
    await db.exec('SET ROLE authenticated');
  };
  const migration = await read('../../supabase/migrations/20261102221638_manual_report_registered_absences.sql');
  const rollback = await read('../../supabase/rollbacks/20261102221638_manual_report_registered_absences.sql');
  const hash = () => scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure");
  await db.exec('RESET ROLE');
  eq(await hash(), '8c5c87549b228c87cc80807066697c6d', 'exact current production baseline reconstructed');
  const reportMigration = await read('../../supabase/migrations/20261022151420_manual_daily_production_report.sql');
  await db.exec(reportMigration.slice(reportMigration.indexOf('create function public.manual_daily_report_v1'), reportMigration.indexOf("notify pgrst,'reload schema';")));
  // The old fixture restores function definitions, not their live ACL. Match
  // the independently inspected production ACL before exercising drift guards.
  await db.exec('REVOKE ALL ON FUNCTION private.manual_daily_report(date,jsonb,integer,uuid) FROM PUBLIC,anon,service_role; GRANT EXECUTE ON FUNCTION private.manual_daily_report(date,jsonb,integer,uuid) TO authenticated;');
  const acl = await scalar("SELECT proacl::text FROM pg_proc WHERE oid='private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure");
  await db.exec(migration);
  const after = await hash();
  await db.exec(rollback);
  eq(await hash(), '8c5c87549b228c87cc80807066697c6d', 'exact rollback before any new references');
  await db.exec(migration);
  eq(await hash(), after, 'repeatable installation after rollback');
  eq(await scalar("SELECT proacl::text FROM pg_proc WHERE oid='private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure"), acl, 'parent ACL unchanged');
  for (const role of ['anon','authenticated','service_role']) eq(await scalar(`SELECT has_function_privilege('${role}','private.manual_report_registered_absences(uuid,date)','EXECUTE')`),false, `${role} cannot supply a sector to the projection`);
  await db.query("UPDATE public.profiles SET role='admin',permissions=permissions||'{\"view_daily_summary\":true,\"register_production\":true,\"view_people_capacity\":true,\"manage_hr_records\":true}',access_scope='{}' WHERE id=$1", [rh]);
  const cell = await scalar("SELECT id FROM public.cells WHERE name='Corte' LIMIT 1");
  const employment = await scalar('SELECT id FROM public.hr_employments WHERE employee_id=$1 LIMIT 1', [pa.id]);
  const schedule = async (id, day, shift, start, end) => db.query('INSERT INTO public.hr_schedules(id,sector_id,employee_id,employment_id,cell_id,cell_name,shift,work_date,starts_at,ends_at,break_minutes) VALUES($1,$2,$3,$4,$5,\'Corte\',$6,$7,$8,$9,0)', [uid(id),lsm,pa.id,employment,cell,shift,day,start,end]);
  const absence = async (id, start, end, sector = lsm, status = 'confirmed') => db.query("INSERT INTO public.hr_absences(id,sector_id,employee_id,employment_id,cell_id,cell_name,starts_at,ends_at,type,status) VALUES($1,$2,$3,$4,$5,'Corte',$6,$7,'falta_parcial',$8)", [uid(id),sector,pa.id,employment,cell,start,end,status]);
  await schedule(920001,'2001-03-05','1º Turno','2001-03-05T06:00:00-03:00','2001-03-05T14:00:00-03:00');
  await schedule(920002,'2001-03-05','3º Turno','2001-03-05T22:00:00-03:00','2001-03-06T06:00:00-03:00');
  await absence(921001,'2001-03-05T08:00:00-03:00','2001-03-05T10:00:00-03:00');
  await absence(921002,'2001-03-05T09:00:00-03:00','2001-03-05T11:00:00-03:00');
  await absence(921003,'2001-03-06T01:00:00-03:00','2001-03-06T02:00:00-03:00');
  await absence(921004,'2001-03-05T08:00:00-03:00','2001-03-05T10:00:00-03:00',cs);
  await absence(921005,'2001-03-05T08:00:00-03:00','2001-03-05T10:00:00-03:00',lsm,'cancelled');
  await absence(921006,'2001-03-09T08:00:00-03:00','2001-03-09T10:00:00-03:00');
  const manualCount = await scalar('SELECT count(*)::int FROM private.manual_daily_report_absences');
  const rpc = async (date, report = null, revision = 0, request = crypto.randomUUID()) => scalar('SELECT public.manual_daily_report_v1($1::date,$2::jsonb,$3::integer,$4::uuid)', [date, report && JSON.stringify(report), revision, request]);
  await scope();
  const initial = await rpc('2001-03-05');
  const rows = initial.registered_absences.rows;
  eq(rows.length,2,'one occurrence per person/cell/productive shift');
  eq(rows.find(row => row.shift==='1º Turno').source_refs.length,2,'overlapping intervals retain both references without duplicating the person');
  eq(rows.find(row => row.shift==='3º Turno').source_refs[0].id,uid(921003),'after-midnight absence belongs to previous productive day');
  eq(rows.every(row => row.type==='ausencia' && row.reason==='' && row.temporal_basis==='registered_schedule'),true,'no medical category or invented justification/hours');
  eq((await rpc('2001-03-09')).registered_absences.pending_count,1,'before 20261229010000: no schedule is a pending reference');
  eq((await rpc('2001-03-06')).registered_absences.rows.length,0,'overnight occurrence not duplicated in the following day');
  eq((await rpc('2001-03-06')).registered_absences.pending_count,0,'overnight occurrence already covered by previous productive shift is not falsely pending');
  await db.exec('RESET ROLE');
  await schedule(920004,'2001-03-04','1º Turno','2001-03-04T06:00:00-03:00','2001-03-04T14:00:00-03:00');
  await absence(921007,'2001-03-04T08:00:00-03:00','2001-03-04T10:00:00-03:00');
  const actorBefore=await scalar('SELECT to_jsonb(p) FROM public.profiles p WHERE id=$1',[rh]);
  await scope();
  const renameRows=(await rpc('2001-03-04')).registered_absences.rows;
  const renameBody={date:'2001-03-04',shift:'1º Turno',supervisors:{},rows:[],absences:renameRows,notes:''};
  const renameSaved=await rpc(renameBody.date,renameBody,0);
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.cells SET name='Corte Renomeado' WHERE id=$1",[cell]);
  await db.query("UPDATE public.profiles SET role='supervisor',allowed_cells=ARRAY['Corte Renomeado'],access_scope=$2 WHERE id=$1",[rh,JSON.stringify({people_teams:{[lsm]:{mode:'assigned',employee_ids:[pa.id],shifts:[],cell_ids:[]}}})]);
  await scope();
  const renamed=await rpc(renameBody.date,{...renameSaved.report,notes:'Preserve original label'},renameSaved.revision);
  eq(renamed.report.absences,renameRows,'historical label is authorized by stable cell UUID after a rename');
  eq(renamed.registered_absences.rows[0].cell_name,'Corte Renomeado','live projection uses current catalogue without rewriting snapshot');
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.cells SET name='Corte' WHERE id=$1",[cell]);
  await db.query('UPDATE public.profiles SET role=$2,allowed_cells=$3,access_scope=$4 WHERE id=$1',[rh,actorBefore.role,actorBefore.allowed_cells,JSON.stringify(actorBefore.access_scope)]);
  await scope();
  let body={date:'2001-03-05',shift:'1º Turno',supervisors:{},rows:[{key:'s1',cell_id:cell,values:{'1º Turno':'5'},total:'5',unit:'sheets',kind:'production',label:'Biesse 1',section:'Seccionadora'}],absences:rows,notes:''};
  const request=crypto.randomUUID();
  let saved=await rpc(body.date,body,0,request);
  eq(await rpc(body.date,body,0,request),saved,'retry preserves receipt, revision and reference snapshot');
  eq(saved.report.absences,rows,'server stores verified snapshot without synthetic manual facts');
  await denied(()=>rpc(body.date,{...saved.report,absences:[{...rows[0],name:'Forged'},rows[1]]},saved.revision),/REGISTERED_ABSENCE_STALE/);
  await denied(()=>rpc(body.date,{...saved.report,absences:[...rows,{id:uid(929999),name:rows[0].name,employee_id:pa.id,cell_name:'Corte',shift:rows[0].shift,type:'falta',reason:'Duplicate',started_on:body.date}]},saved.revision),/DUPLICATE_REGISTERED_ABSENCE/);
  for (const identity of [{operator_id:rows[0].operator_id},{name:rows[0].name.toUpperCase()}]) {
    await denied(()=>rpc(body.date,{...saved.report,absences:[...rows,{id:uid(929997),name:rows[0].name,cell_name:'Corte',shift:rows[0].shift,type:'falta',reason:'Duplicate',started_on:body.date,...identity}]},saved.revision),/DUPLICATE_REGISTERED_ABSENCE/);
  }
  eq(rows.every(row => /^hr\/[a-f0-9]{32}$/.test(row.id)),true,'registered references occupy a separate non-UUID ID namespace');
  await denied(()=>rpc('2001-03-08',{...body,date:'2001-03-08',rows:[],absences:[{id:rows[0].id,name:'Other manual person',cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Collision attempt',started_on:'2001-03-08'}]},0),/invalid input syntax for type uuid/);
  eq((await rpc(body.date)).report.absences,rows,'another manual date cannot shadow a registered snapshot ID');
  await db.exec('RESET ROLE');
  await schedule(920003,'2001-03-11','3º Turno','2001-03-11T22:00:00-03:00','2001-03-12T06:00:00-03:00');
  await absence(921008,'2001-03-12T01:00:00-03:00','2001-03-12T08:00:00-03:00');
  await scope();
  eq((await rpc('2001-03-12')).registered_absences.pending_count,1,'partially covered adjacent interval remains pending');
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT count(*)::int FROM private.manual_daily_report_absences'),manualCount,'no feedback loop into writable manual facts');
  eq(Number(await scalar("SELECT realized_quantity FROM public.production_entries WHERE date='2001-03-05' AND cell='Corte'")),5,'original production write remains stable');
  await db.query("UPDATE public.hr_absences SET status='cancelled',revision=revision+1 WHERE id=$1",[uid(921003)]);
  await scope();
  eq((await rpc(body.date)).report.absences,rows,'source cancellation does not rewrite historical report');
  saved=await rpc(body.date,{...saved.report,notes:'Preserve snapshot'},saved.revision);
  eq(saved.report.absences,rows,'unmodified historical references can accompany a production edit');
  saved=await rpc(body.date,{...saved.report,absences:[]},saved.revision);
  eq(saved.report.absences,[],'remove from document without cancelling source');
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT status FROM public.hr_absences WHERE id=$1',[uid(921001)]),'confirmed','document removal never cancels original HR occurrence');
  const foreign=await scalar('SELECT count(*)::int FROM public.hr_absences WHERE sector_id=$1',[cs]);
  eq(foreign,1,'foreign source preserved');
  // Older report versions accepted arbitrary source text on manual facts.
  // That text must never make a legacy manual fact a trusted HR snapshot.
  const legacy={date:'2001-03-10',shift:'1º Turno',supervisors:{},rows:[],absences:[{id:uid(929998),source:'hr_absence',source_refs:[{id:uid(921001),revision:1}],employee_id:pa.id,name:rows[0].name,cell_id:cell,cell_name:'Corte',shift:'1º Turno',type:'falta',reason:'Legacy manual fact',temporal_basis:'registered_schedule',started_on:'2001-03-10',revision:1}]};
  await db.query('INSERT INTO private.manual_daily_reports(sector_id,productive_date,body,updated_by) VALUES($1,$2,$3,$4)',[lsm,legacy.date,JSON.stringify(legacy),rh]);
  await db.query('INSERT INTO private.manual_daily_report_absences(id,sector_id,started_on,body,revision) VALUES($1,$2,$3,$4,1)',[uid(929998),lsm,legacy.date,JSON.stringify(legacy.absences[0])]);
  await scope();
  const legacySaved=await rpc(legacy.date,legacy,1);
  eq(legacySaved.report.absences[0].type,'falta','legacy arbitrary source text remains an ordinary editable manual fact');
  await registeredShiftChecks({ db, uid, lsm, pa, cell, employment, scope, scalar, rpc, eq });
  await absenceDetailsChecks({ db, uid, lsm, cs, rh, pa, cell, employment, scope, scalar, rpc, eq, denied });
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.profiles SET permissions=permissions||'{\"view_people_capacity\":false,\"manage_hr_records\":false,\"approve_vacations\":false,\"manage_people_schedules\":false}',role='operator' WHERE id=$1",[rh]);
  await scope();
  eq((await rpc(body.date)).registered_absences.rows,[],'report access does not grant capacity/HR access');
  eq((await rpc(body.date)).registered_absences.available,false,'unavailable permission is not an authoritative zero');
  const replay=await rpc(body.date,body,0,request);
  eq(replay.registered_absences.rows,[],'idempotent replay refreshes live projection under current authorization');
  eq(replay.report.absences,rows,'receipt document remains historical without exposing a live unauthorized projection');
  await db.exec('RESET ROLE');
  await denied(()=>db.exec(rollback),/REGISTERED_ABSENCE_RECONCILIATION_REQUIRED/); await db.exec('ROLLBACK');
  eq(await hash(),after,'rollback refuses to strand audited reference snapshots');
  console.log(JSON.stringify({suite:'registered-absences',checks,result:'passed',network:false,production_mutations:0}));
};
await import('../people-supervisors/operational.mjs');

// 20261229010000: sem jornada no dia, célula e turno vêm do vínculo ou do cadastro, na ordem da lista de pessoas.
async function registeredShiftChecks({ db, uid, lsm, pa, cell, employment, scope, scalar, rpc, eq }) {
  const check = eq;
  const migration = await read('../../supabase/migrations/20261229010000_manual_report_absences_registered_shift_v1.sql');
  const rollback = await read('../../supabase/rollbacks/20261229010000_manual_report_absences_registered_shift_v1.sql');
  const projectionHash = () => scalar("SELECT md5(prosrc) FROM pg_proc WHERE oid='private.manual_report_registered_absences(uuid,date)'::regprocedure");
  const projection = async date => { await scope(); const value = (await rpc(date)).registered_absences; await db.exec('RESET ROLE'); return value; };
  const summary = rows => rows.map(row => [row.shift, row.cell_name, row.shift_basis ?? null, row.temporal_basis, row.source_refs.map(ref => ref.id)]);
  const occurrence = (id, start, end, { cellId = null, allocation = null } = {}) => db.query(
    "INSERT INTO public.hr_absences(id,sector_id,employee_id,employment_id,allocation_id,cell_id,cell_name,starts_at,ends_at,type,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'falta_parcial','confirmed')",
    [uid(id), lsm, pa.id, employment, allocation && uid(allocation), cellId, cellId ? 'Corte' : null, start, end]);
  const allocation = (id, shift, from, until) => db.query(
    "INSERT INTO public.hr_allocations(id,sector_id,employee_id,employment_id,cell_id,cell_name,shift,valid_from,valid_until) VALUES($1,$2,$3,$4,$5,'Corte',$6,$7,$8)",
    [uid(id), lsm, pa.id, employment, cell, shift, from, until]);

  await db.exec('RESET ROLE');
  check(await projectionHash(), '07db7065ef717d8c4cc8875af98394fe', 'the migration guard names the projection installed in production');
  const scheduledBefore = await projection('2001-03-04');
  const partialBefore = await projection('2001-03-12');
  const unscheduledBefore = await projection('2001-03-09');
  check(unscheduledBefore.pending_count, 1, 'before: an occurrence without a schedule is only pending');
  await db.exec(migration);
  const installed = await projectionHash();
  for (const role of ['anon', 'authenticated', 'service_role']) check(await scalar(`SELECT has_function_privilege('${role}','private.manual_report_registered_absences(uuid,date)','EXECUTE')`), false, `${role} still cannot call the projection`);
  check(await projection('2001-03-04'), scheduledBefore, 'rows matched by a schedule stay byte-identical');
  check(await projection('2001-03-12'), partialBefore, 'a schedule covering only part of the occurrence stays pending');

  const unscheduled = await projection('2001-03-09');
  check(unscheduled.pending_count, 0, 'no schedule: the occurrence enters the report');
  check(summary(unscheduled.rows), [['1º Turno', 'Corte', 'operator', 'registered_schedule', [uid(921006)]]], 'shift from the operator registration, cell from the occurrence');

  await allocation(922001, '3', '2001-04-02', '2001-04-02');
  await occurrence(921010, '2001-04-02T08:00:00-03:00', '2001-04-02T10:00:00-03:00', { allocation: 922001 });
  check(summary((await projection('2001-04-02')).rows), [['3º Turno', 'Corte', 'absence_allocation', 'registered_schedule', [uid(921010)]]], 'the occurrence allocation decides first');

  await allocation(922002, '2º Turno', '2001-04-05', '2001-04-05');
  await occurrence(921011, '2001-04-05T08:00:00-03:00', '2001-04-05T10:00:00-03:00');
  check(summary((await projection('2001-04-05')).rows), [['2º Turno', 'Corte', 'allocation', 'registered_schedule', [uid(921011)]]], 'past day: the allocation in force comes before the operator, as in the people list');

  await allocation(922003, '2', '2099-01-05', '2099-01-05');
  await occurrence(921012, '2099-01-05T08:00:00-03:00', '2099-01-05T10:00:00-03:00');
  check(summary((await projection('2099-01-05')).rows), [['1º Turno', 'Corte', 'operator', 'registered_schedule', [uid(921012)]]], 'today onwards: the operator registration comes first, as in the people list');

  const person = await scalar('SELECT to_jsonb(e) FROM public.hr_employees e WHERE id=$1', [pa.id]);
  await db.query("UPDATE public.hr_employees SET operator_id=NULL,source_details=coalesce(source_details,'{}')||'{\"cell_name\":\"corte\",\"shift\":\"3º Turno\"}' WHERE id=$1", [pa.id]);
  await occurrence(921013, '2001-04-08T08:00:00-03:00', '2001-04-08T10:00:00-03:00');
  check(summary((await projection('2001-04-08')).rows), [['3º Turno', 'Corte', 'person', 'registered_schedule', [uid(921013)]]], 'without operator or allocation: cell and shift of the person registration');
  await db.query("UPDATE public.hr_employees SET source_details='{}' WHERE id=$1", [pa.id]);
  await occurrence(921014, '2001-04-09T08:00:00-03:00', '2001-04-09T10:00:00-03:00');
  const unknown = await projection('2001-04-09');
  check([unknown.rows, unknown.pending_count], [[], 1], 'nothing registered: still pending, never guessed');
  await db.query('UPDATE public.hr_employees SET operator_id=$2,source_details=$3 WHERE id=$1', [pa.id, person.operator_id, JSON.stringify(person.source_details)]);

  const schedule = (id, day, shift, start, end) => db.query("INSERT INTO public.hr_schedules(id,sector_id,employee_id,employment_id,cell_id,cell_name,shift,work_date,starts_at,ends_at,break_minutes) VALUES($1,$2,$3,$4,$5,'Corte',$6,$7,$8,$9,0)", [uid(id), lsm, pa.id, employment, cell, shift, day, start, end]);
  await schedule(923001, '2001-04-15', '2º Turno', '2001-04-15T14:15:00-03:00', '2001-04-15T23:00:00-03:00');
  await occurrence(921017, '2001-04-15T07:00:00-03:00', '2001-04-15T10:00:00-03:00');
  check(summary((await projection('2001-04-15')).rows), [['2º Turno', 'Corte', 'day_schedule', 'registered_schedule', [uid(921017)]]], 'hours launched outside the day schedule: the day schedule decides the shift');
  await occurrence(921016, '2001-03-05T15:00:00-03:00', '2001-03-05T16:00:00-03:00');
  const twoShifts = await projection('2001-03-05');
  check([twoShifts.rows.some(row => row.source_refs.some(ref => ref.id === uid(921016))), twoShifts.pending_count], [false, 1], 'a day with schedules in two shifts stays pending, never guessed');

  await occurrence(921015, '2001-04-10T23:00:00-03:00', '2001-04-11T02:00:00-03:00', { cellId: cell });
  check(summary((await projection('2001-04-10')).rows), [['1º Turno', 'Corte', 'operator', 'registered_schedule', [uid(921015)]]], 'a short occurrence past midnight belongs to the day it starts');
  const nextDay = await projection('2001-04-11');
  check([nextDay.rows, nextDay.pending_count], [[], 0], 'and is neither repeated nor pending on the next day');

  await scope();
  const report = { date: '2001-03-09', shift: '1º Turno', supervisors: {}, rows: [], absences: unscheduled.rows, notes: '' };
  const saved = await rpc(report.date, report, 0);
  check(saved.report.absences, unscheduled.rows, 'the server accepts the registered-shift reference');
  await db.exec('RESET ROLE');
  await db.exec(rollback);
  check(await projectionHash(), '07db7065ef717d8c4cc8875af98394fe', 'rollback restores the exact previous projection');
  check((await projection('2001-03-09')).pending_count, 1, 'after rollback the occurrence is pending again');
  await scope();
  const kept = await rpc(report.date, { ...saved.report, notes: 'Synthetic edit after rollback' }, saved.revision);
  check(kept.report.absences, unscheduled.rows, 'a report saved with the new rows stays valid after rollback');
  await db.exec('RESET ROLE');
  await db.exec(migration);
  check(await projectionHash(), installed, 'reinstall is repeatable');
}
