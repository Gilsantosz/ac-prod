import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

globalThis.__PEOPLE_AFTER_BULK_TESTS = async (db, { uid, lsm, cs, rh, people, allocations }) => {
  let checks = 0, serial = 995000;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (sector = lsm) => {
    await db.exec('RESET ROLE');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [rh, JSON.stringify({ 'x-client-info': 'acprod-workspace/1/' + sector })]);
    await db.exec('SET ROLE authenticated');
  };
  const ownerScalar = async sql => { await db.exec('RESET ROLE'); const result = await scalar(sql); await scope(); return result; };
  const command = (entity, payload, revision = null, request = uid(++serial)) =>
    scalar('select public.hr_command_v1($1,$2,$3,$4,$5)', [request, entity, 'save', JSON.stringify(payload), revision]);
  const bulk = (rows, request = uid(++serial)) => scalar("select public.save_people_bulk_v1($1,'allocation',$2,false)", [request, JSON.stringify(rows)]);
  const migration = await readFile(new URL('../../supabase/migrations/20261123143000_people_allocation_advisory_v1.sql', import.meta.url), 'utf8');
  const rollback = await readFile(new URL('../../supabase/rollbacks/20261123143000_people_allocation_advisory_v1.sql', import.meta.url), 'utf8');
  await db.exec('RESET ROLE');
  const before = await scalar("select pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure)");
  const beforeBulk = await scalar("select pg_get_functiondef('private.people_bulk_create(uuid,text,jsonb,boolean)'::regprocedure)");
  const beforeMarker = await scalar("select pg_get_functiondef('public.get_people_capacity_release_state()'::regprocedure)");
  const beforeRows = await scalar("select md5(coalesce(jsonb_agg(to_jsonb(a) order by id)::text,'')) from public.hr_allocations a");
  const beforeAcl = await scalar("select proacl::text from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure");
  await db.exec(migration);
  const marker = await scalar('select public.get_people_capacity_release_state()');
  eq(marker, { migration_version: '20261123143000', release_version: '20261123_people_allocation_advisory_v1', schema_ready: true }, 'publication requires the installed advisory rule');
  await db.exec('SET ROLE anon');
  eq(await scalar('select public.get_people_capacity_release_state()'), marker, 'anonymous release check reveals metadata only');
  await db.exec('RESET ROLE');
  eq(await scalar("select md5(coalesce(jsonb_agg(to_jsonb(a) order by id)::text,'')) from public.hr_allocations a"), beforeRows, 'migration preserves all assignments');
  eq(await scalar("select proacl::text from pg_proc where oid='private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure"), beforeAcl, 'ACL unchanged');
  eq(await scalar("select count(*)::int from pg_indexes where indexname in ('hr_allocations_person_shift_plan_v1','hr_allocations_sector_plan_v1','hr_employee_sectors_sector_person_v1','hr_capacity_models_sector_plan_v1')"), 4, 'targeted indexes created');
  await db.query("update public.profiles set permissions=permissions||'{\"manage_hr_records\":true,\"manage_people_schedules\":true,\"approve_vacations\":true}'::jsonb where id=$1", [rh]);
  // This is synthetic legacy data in the isolated fixture, never production.
  await db.query("update public.hr_allocations set shift='1' where employee_id=$1", [people[0].employee.id]);
  await scope();
  const groupId = uid(++serial);
  const group = await bulk(allocations, groupId);
  eq(group.records.length, 2, 'overlaps do not block a group');
  eq(group.records.every(row => row.planning_warnings?.[0]?.code === 'HR_ALLOCATION_OVERLAP'), true, 'normalized legacy and display shifts both warn');
  eq(await bulk(allocations, groupId), group, 'retry returns the exact receipt and warnings');
  const otherShift = await command('allocation', { ...allocations[0], shift: '2', valid_from: '2034-01-01' });
  eq(otherShift.warnings, undefined, 'a different shift is not an overlap');
  const edited = await command('allocation', { id: otherShift.record.id, valid_until: '2034-01-02' }, otherShift.record.revision);
  eq(edited.warnings, undefined, 'editing excludes itself');
  await denied(() => command('allocation', { id: edited.record.id, valid_until: '2034-01-03' }, otherShift.record.revision), /HR_STALE_REVISION/);
  const personId = uid(++serial), employmentId = uid(++serial);
  await db.exec('RESET ROLE');
  await db.query('insert into public.hr_employees(id,sector_id,name,created_by) values($1,$2,$3,$4)', [personId, lsm, 'Allocation support synthetic fixture', rh]);
  await db.query('insert into public.hr_employee_sectors(employee_id,sector_id) values($1,$2)', [personId, lsm]);
  await db.query("insert into public.hr_employments(id,sector_id,employee_id,status,admission_date,created_by) values($1,$2,$3,'active','2020-01-01',$4)", [employmentId, lsm, personId, rh]);
  await scope();
  const plan = { ...allocations[0], employment_id: employmentId, valid_from: '2035-01-01', valid_until: '2035-01-10', allocation_fraction: 0.5 };
  const first = await command('allocation', plan);
  eq(first.warnings, undefined, 'first allocation needs no schedule or calibrated model');
  await command('allocation', { ...plan, valid_from: '2035-01-11', valid_until: '2035-01-20' });
  const across = await command('allocation', { ...plan, valid_until: '2035-01-20' });
  eq(across.warnings, undefined, 'nonoverlapping half-shifts are not incorrectly summed');
  const overlap = await command('allocation', { ...plan, valid_from: '2035-01-10', valid_until: '2035-01-10' });
  eq(overlap.warnings?.[0]?.code, 'HR_ALLOCATION_OVERLAP', 'inclusive last day is evaluated');
  await denied(() => command('allocation', { ...plan, allocation_fraction: 0 }), /check|fraction|constraint/i);
  await denied(() => command('allocation', { ...plan, valid_until: '2034-12-31' }), /check|valid|constraint/i);
  const beforeInvalid = await ownerScalar("select count(*)::int from public.hr_allocations");
  await denied(() => bulk([allocations[0], { ...allocations[1], cell_id: uid(777777) }]), /HR_|foreign|constraint/i);
  eq(await ownerScalar("select count(*)::int from public.hr_allocations"), beforeInvalid, 'invalid resource rolls back the entire group');
  // Cross-sector authority and idempotency remain mandatory.
  await scope(cs);
  await denied(() => bulk(allocations, groupId), /HR_|SECTOR/);
  await scope();
  // Actual time intervals remain authoritative and cannot be booked twice.
  const schedule = { employment_id: employmentId, allocation_id: first.record.id, cell_id: plan.cell_id, shift: plan.shift, work_date: '2035-01-02', starts_at: '2035-01-02T09:00:00Z', ends_at: '2035-01-02T17:00:00Z', break_minutes: 0, break_intervals: [] };
  await denied(() => command('schedule', { ...schedule, shift: '2' }), /HR_ALLOCATION_MISMATCH/);
  await command('schedule', schedule);
  await denied(() => command('schedule', schedule), /HR_PERSON_DOUBLE_BOOKED/);
  const adjacent = await command('schedule', { ...schedule, starts_at: '2035-01-02T17:00:00Z', ends_at: '2035-01-02T18:00:00Z' });
  eq(Date.parse(adjacent.record.starts_at), Date.parse('2035-01-02T17:00:00Z'), 'adjacent real hours do not overlap');
  if (globalThis.__HR_FIXTURE_CLIENT) {
    const left = globalThis.__HR_FIXTURE_CLIENT(), right = globalThis.__HR_FIXTURE_CLIENT();
    for (const target of [left, right]) {
      await target.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [rh, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${lsm}` })]);
      await target.exec("SET ROLE authenticated; SET statement_timeout='10s';");
    }
    const invoke = async (target, entity, input) => (await target.query("select public.hr_command_v1($1,$2,'save',$3,null) result", [uid(++serial), entity, JSON.stringify(input)])).rows[0].result;
    const concurrentPlan = { ...plan, valid_from: '2036-01-01', valid_until: '2036-01-01', allocation_fraction: 1 };
    await left.exec('BEGIN');
    const original = await invoke(left, 'allocation', concurrentPlan);
    let settled = false;
    const waiting = invoke(right, 'allocation', concurrentPlan).then(result => { settled = true; return { result }; }, error => { settled = true; return { error }; });
    await new Promise(resolve => setTimeout(resolve, 150));
    eq(settled, false, 'concurrent allocation waits for the person lock');
    await left.exec('COMMIT');
    const saved = await waiting;
    if (saved.error) throw saved.error;
    eq(original.warnings, undefined, 'first concurrent allocation has no overlap');
    eq(saved.result.warnings?.[0]?.code, 'HR_ALLOCATION_OVERLAP', 'waiting allocation sees the committed plan and saves with warning');
    const concurrentSchedule = { ...schedule, work_date: '2035-01-03', starts_at: '2035-01-03T09:00:00Z', ends_at: '2035-01-03T17:00:00Z' };
    await left.exec('BEGIN');
    await invoke(left, 'schedule', concurrentSchedule);
    const collision = invoke(right, 'schedule', concurrentSchedule).then(result => ({ result }), error => ({ error }));
    await new Promise(resolve => setTimeout(resolve, 150));
    await left.exec('COMMIT');
    eq(/HR_PERSON_DOUBLE_BOOKED/.test((await collision).error?.message || ''), true, 'concurrent real hours still cannot be duplicated');
  }
  await db.exec('RESET ROLE');
  const retained = await scalar("select md5(coalesce(jsonb_agg(to_jsonb(a) order by id)::text,'')) from public.hr_allocations a");
  await db.exec(rollback);
  eq(await scalar("select pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure)"), before, 'exact command rollback');
  eq(await scalar("select pg_get_functiondef('private.people_bulk_create(uuid,text,jsonb,boolean)'::regprocedure)"), beforeBulk, 'exact group rollback');
  eq(await scalar("select pg_get_functiondef('public.get_people_capacity_release_state()'::regprocedure)"), beforeMarker, 'exact publication marker rollback');
  eq(await scalar("select md5(coalesce(jsonb_agg(to_jsonb(a) order by id)::text,'')) from public.hr_allocations a"), retained, 'rollback preserves records');
  await db.exec(migration);
  console.log('PEOPLE_ALLOCATION_ADVISORY_OK', checks, 'checks; no-schedule planning, legacy shifts, group retry, integrity, ACL, indexes and rollback; synthetic data only');
  if (globalThis.__PEOPLE_AFTER_ADVISORY_TESTS) await globalThis.__PEOPLE_AFTER_ADVISORY_TESTS(db, { uid, lsm, cs, rh });
};
await import('./bulk-create.mjs');
