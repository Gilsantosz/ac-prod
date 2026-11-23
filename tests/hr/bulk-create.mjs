import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

globalThis.__PEOPLE_AFTER_VISUAL_TESTS = async (db, { uid, lsm, cs, rh, a }) => {
  let checks = 0, serial = 990000;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (user = rh, sector = lsm) => {
    await db.exec('RESET ROLE');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [user, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
    await db.exec('SET ROLE authenticated');
  };
  const ownerScalar = async sql => { await db.exec('RESET ROLE'); const value = await scalar(sql); await scope(); return value; };
  const bulk = (entity, rows, approve = false, request = uid(++serial)) => scalar('select public.save_people_bulk_v1($1,$2,$3,$4)', [request, entity, JSON.stringify(rows), approve]);
  await db.exec('RESET ROLE');
  await db.exec(await readFile(new URL('../../supabase/migrations/20261122223000_people_bulk_create_v1.sql', import.meta.url), 'utf8'));
  eq(await scalar("select has_function_privilege('anon','public.save_people_bulk_v1(uuid,text,jsonb,boolean)','execute')"), false);
  eq(await scalar("select has_function_privilege('authenticated','public.save_people_bulk_v1(uuid,text,jsonb,boolean)','execute')"), true);
  await db.query("update public.profiles set access_scope='{}',permissions=permissions||'{\"manage_hr_records\":true,\"approve_vacations\":true,\"manage_people_schedules\":true}' where id=$1", [rh]);
  await scope();
  const cell = await ownerScalar("select id from public.cells where name='Corte' limit 1");
  const people = [];
  await db.exec('RESET ROLE');
  for (let i = 0; i < 2; i++) {
    const employee = { id: uid(++serial) }, employment = { id: uid(++serial) };
    await db.query('insert into public.hr_employees(id,sector_id,name,created_by) values($1,$2,$3,$4)', [employee.id, lsm, `Bulk synthetic ${i}`, rh]);
    await db.query('insert into public.hr_employee_sectors(employee_id,sector_id) values($1,$2)', [employee.id, lsm]);
    await db.query("insert into public.hr_employments(id,sector_id,employee_id,status,admission_date,created_by) values($1,$2,$3,'active','2020-01-01',$4)", [employment.id, lsm, employee.id, rh]);
    people.push({ employee, employment });
  }
  await scope();
  const allocations = people.map(person => ({ employment_id: person.employment.id, cell_id: cell, shift: '1º Turno', valid_from: '2034-01-01' }));
  const rid = uid(++serial);
  const saved = await bulk('allocation', allocations, false, rid);
  eq(saved.records.length, 2, 'creates one allocation for each employment');
  eq(await bulk('allocation', allocations, false, rid), saved, 'replay creates no duplicates');
  await denied(() => bulk('allocation', [...allocations].reverse(), false, rid), /HR_IDEMPOTENCY_CONFLICT/);
  const schedules = saved.records.map(row => ({ employment_id: row.employment_id, allocation_id: row.id, cell_id: cell, shift: row.shift, work_date: '2034-01-02', starts_at: '2034-01-02T09:00:00Z', ends_at: '2034-01-02T17:00:00Z', break_minutes: 60, break_intervals: [{ start: '2034-01-02T12:00:00Z', end: '2034-01-02T13:00:00Z' }] }));
  eq((await bulk('schedule', schedules)).records.length, 2);
  const before = await ownerScalar('select count(*)::int from public.hr_schedules');
  const rollbackRows = schedules.map((row, index) => ({ ...row, work_date: '2034-01-03', starts_at: '2034-01-03T09:00:00Z', ends_at: index ? '2034-01-03T08:00:00Z' : '2034-01-03T17:00:00Z', break_minutes: 0, break_intervals: [] }));
  await denied(() => bulk('schedule', rollbackRows), /HR_|jornada|interval|SCHEDULE|range lower bound/i);
  eq(await ownerScalar('select count(*)::int from public.hr_schedules'), before, 'invalid second record rolls back the entire group');
  await denied(() => bulk('schedule', schedules), /HR_|sobrep|overlap/i);
  const plans = people.map(person => ({ employee_id: person.employee.id, start_date: '2034-02-01', end_date: '2034-02-10', abono_days: 0 }));
  const plansId = uid(++serial);
  const planned = await bulk('vacation', plans, false, plansId);
  eq(planned.records.every(row => row.status === 'draft'), true);
  eq(await bulk('vacation', plans, false, plansId), planned);
  const approvedId = uid(++serial);
  const approvedPlans = plans.map((row, index) => ({ ...row, start_date: `2034-03-${index ? '15' : '01'}`, end_date: `2034-03-${index ? '24' : '10'}` }));
  const approved = await bulk('vacation', approvedPlans, true, approvedId);
  eq(approved.records.every(row => row.status === 'approved'), true, 'individual dates and approvals persist together');
  eq(await bulk('vacation', approvedPlans, true, approvedId), approved);
  const count = await ownerScalar('select count(*)::int from public.hr_vacation_requests');
  const invalidPlan = plans.map((row, index) => ({ ...row, start_date: '2034-04-01', end_date: index ? '2034-03-01' : '2034-04-10' }));
  await denied(() => bulk('vacation', invalidPlan), /HR_|Confira/);
  eq(await ownerScalar('select count(*)::int from public.hr_vacation_requests'), count);
  await denied(() => bulk('vacation', [plans[0], plans[0]]), /HR_INVALID_BULK/);
  await denied(() => bulk('employee', plans), /HR_INVALID_BULK/);
  await denied(() => bulk('vacation', []), /HR_INVALID_BULK/);
  await denied(() => bulk('vacation', Array.from({ length: 101 }, () => plans[0])), /HR_INVALID_BULK/);
  await denied(() => bulk('vacation', [{ ...plans[0], id: planned.records[0].id }]), /HR_INVALID_BULK/);
  if (globalThis.__HR_FIXTURE_CLIENT) {
    const left = globalThis.__HR_FIXTURE_CLIENT(), right = globalThis.__HR_FIXTURE_CLIENT();
    for (const target of [left, right]) {
      await target.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [rh, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${lsm}` })]);
      await target.exec("SET ROLE authenticated; SET statement_timeout='10s';");
    }
    const invoke = async (target, input, request) => (await target.query('select public.save_people_bulk_v1($1,$2,$3,false) result', [request, 'schedule', JSON.stringify(input)])).rows[0].result;
    const rowsFor = date => schedules.map(row => ({ ...row, work_date: date, starts_at: `${date}T09:00:00Z`, ends_at: `${date}T17:00:00Z`, break_minutes: 0, break_intervals: [] }));
    // Independent sessions: a reversed group must wait for the complete person
    // lock set, then commit without acquiring locks in opposite order.
    await left.exec('BEGIN');
    const first = await invoke(left, rowsFor('2034-06-01'), uid(++serial));
    let settled = false;
    const waiting = invoke(right, rowsFor('2034-06-02').reverse(), uid(++serial)).then(result => { settled = true; return { result }; }, error => { settled = true; return { error }; });
    await new Promise(resolve => setTimeout(resolve, 350));
    eq(settled, false, 'overlapping group waits for the active transaction');
    await left.exec('COMMIT');
    const next = await waiting;
    if (next.error) throw next.error;
    eq(first.records.length, 2); eq(next.result.records.length, 2);
    // Two callers retrying the same parent request receive the same records.
    const retryId = uid(++serial), retryRows = rowsFor('2034-06-03');
    await left.exec('BEGIN');
    const original = await invoke(left, retryRows, retryId);
    const replay = invoke(right, retryRows, retryId);
    await new Promise(resolve => setTimeout(resolve, 350));
    await left.exec('COMMIT');
    eq(await replay, original, 'concurrent replay returns the original group');
    eq(await ownerScalar("select count(*)::int from public.hr_schedules where work_date='2034-06-03'"), 2, 'concurrent retry does not duplicate records');
  }
  await scope(a);
  await denied(() => bulk('vacation', plans, true), /HR_|permiss|aprova/i);
  await scope(rh, cs);
  await denied(() => bulk('allocation', allocations, false, rid), /HR_IDEMPOTENCY_CONFLICT|HR_.*SECTOR/);
  await scope();
  await db.exec('RESET ROLE');
  await db.query("update public.profiles set permissions='{\"manage_hr_records\":false,\"manage_people_schedules\":false,\"approve_vacations\":false,\"view_people_capacity\":true}' where id=$1", [rh]);
  await scope();
  await denied(() => bulk('allocation', allocations, false, rid), /HR_COMMAND_DENIED/);
  await db.exec('RESET ROLE');
  console.log('PEOPLE_BULK_CREATE_OK', checks, 'checks; atomic save, rollback, retry, scopes and approval; isolated PostgreSQL');
  if (globalThis.__PEOPLE_AFTER_BULK_TESTS) await globalThis.__PEOPLE_AFTER_BULK_TESTS(db, { uid, lsm, cs, rh, people, allocations });
};
await import('./visual-vacation-approval.mjs');
