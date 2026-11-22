import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
const read = p => fs.readFile(new URL(p, import.meta.url), 'utf8');

globalThis.__PEOPLE_AFTER_OPERATIONAL_TESTS = async (db, { uid, lsm, cs, rh, a, b, pa, pb }) => {
  let checks = 0, serial = 980000;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (fn, pattern) => { await assert.rejects(fn, pattern); checks++; };
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (user = a, sector = lsm) => {
    await db.exec('RESET ROLE');
    await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)", [user, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
    await db.exec('SET ROLE authenticated');
  };
  const command = (id, revision, requestId = uid(++serial), emergency = false) => scalar(
    "select public.hr_command_v1($1,'vacation','approve_visual',$2,$3)",
    [requestId, JSON.stringify({ id, status: 'approved', emergency }), revision]);
  const control = (payload, revision = null, requestId = uid(++serial)) => scalar(
    'select public.save_people_control_vacation_v1($1,$2,$3)', [requestId, JSON.stringify(payload), revision]);
  const migration = await read('../../supabase/migrations/20261028152214_vacation_visual_approval.sql');
  const rollback = await read('../../supabase/rollbacks/20261028152214_vacation_visual_approval.sql');
  await db.exec('RESET ROLE');
  // The existing migration chain supplies the production definitions and real
  // tables, ACLs, supervision and command helpers before this guarded patch.
  const original = await scalar("select md5(jsonb_agg(to_jsonb(v) order by id)::text) from public.hr_vacation_requests v");
  const identities = ['private.hr_command(uuid,text,text,jsonb,integer)', 'private.people_control_vacation(uuid,jsonb,integer)', 'private.hr_workspace_snapshot(date,date)'];
  const acl = await scalar('select jsonb_agg(proacl::text order by oid) from pg_proc where oid=any($1::regprocedure[])', [identities]);
  await db.exec(migration);
  eq(await scalar("select md5(jsonb_agg(to_jsonb(v) order by id)::text) from public.hr_vacation_requests v"), original, 'migration preserves every existing vacation');
  eq(await scalar('select jsonb_agg(proacl::text order by oid) from pg_proc where oid=any($1::regprocedure[])', [identities]), acl, 'existing ACLs preserved');
  const baselineLedger = await scalar('select count(*)::int from public.hr_vacation_ledger');
  await db.query("update public.hr_workspace_settings set official_approvals_enabled=false,rules_homologated=false,calendar_homologated=false,balances_homologated=false where sector_id=$1", [lsm]);
  await db.query("update public.profiles set permissions=permissions||'{\"approve_vacations\":true,\"manage_hr_records\":false}'::jsonb where id=any($1::uuid[])", [[a,b]]);
  await scope();
  const draft = (await control({ employee_id: pa.id, start_date: '2026-11-10', end_date: '2026-11-14', control_confirmed: false })).record;
  const requestId = uid(++serial);
  const approved = await command(draft.id, draft.revision, requestId);
  eq(approved.record.status, 'approved', 'pending references do not block approval');
  eq(approved.record.control_confirmed, true);
  eq(approved.record.approval_kind, 'regular');
  eq(await command(draft.id, draft.revision, requestId), approved, 'retries are idempotent');
  await denied(() => command(draft.id, draft.revision), /HR_STALE_REVISION/);
  await db.exec('RESET ROLE');
  eq(await scalar('select count(*)::int from public.hr_vacation_ledger'), baselineLedger, 'visual approval does not debit a homologated HR balance');
  eq(await scalar("select legal_validation->>'mode' from public.hr_vacation_requests where id=$1", [draft.id]), 'visual_control');
  eq(await scalar("select count(*)::int from private.hr_record_revisions where entity_id=$1 and operation='approve_visual'", [draft.id]), 1);

  // The server derives emergency approval from canonical dates, even if the
  // caller's old preview did not know the acquisition/concession had changed.
  for (const [start, end, acquisitionStart, acquisitionEnd, concessionEnd] of [
    ['2027-02-10', '2027-02-14', '2024-01-01', '2024-12-31', '2025-12-31'],
    ['2027-03-10', '2027-03-14', '2030-01-01', '2030-12-31', '2031-12-31'],
  ]) {
    await scope();
    const planned = (await control({ employee_id: pa.id, start_date: start, end_date: end, control_confirmed: false })).record;
    await db.exec('RESET ROLE');
    const employment = await scalar('select employment_id from public.hr_vacation_requests where id=$1', [planned.id]);
    const periodId = uid(++serial);
    await db.query(`insert into public.hr_vacation_periods(id,sector_id,employee_id,employment_id,acquisition_start,acquisition_end,concession_end,entitlement_days,validation_status,created_by)
      values($1,$2,$3,$4,$5,$6,$7,0,'pending',$8)`, [periodId, lsm, pa.id, employment, acquisitionStart, acquisitionEnd, concessionEnd, a]);
    await db.query('update public.hr_vacation_requests set period_id=$1 where id=$2', [periodId, planned.id]);
    await scope();
    const emergency = await command(planned.id, planned.revision);
    eq(emergency.record.status, 'approved');
    eq(emergency.record.approval_kind, 'emergency', 'out-of-period approval is recorded without RH prerequisites');
    const refreshed = await scalar("select public.get_people_control_workspace_v1('2027-01-01','2027-12-31')");
    eq(refreshed.vacations.find(v => v.id === planned.id).approval_kind, 'emergency', 'emergency label survives history reload');
    await db.exec('RESET ROLE');
    eq(await scalar("select count(*)::int from private.hr_record_revisions where entity_id=$1 and operation='approve_visual_emergency'", [planned.id]), 1);
  }

  await scope();
  const editable = await control({ id: draft.id, employee_id: pa.id, start_date: '2026-11-11', end_date: '2026-11-15', control_confirmed: true }, approved.record.revision);
  eq(editable.record.status, 'approved', 'editing retains the visual decision and identity');
  const cancelled = await control({ id: draft.id, employee_id: pa.id, cancel: true }, editable.record.revision);
  eq(cancelled.record.status, 'cancelled');
  await denied(() => command(draft.id, cancelled.record.revision), /decisão de RH|HR_TERMINAL/);
  await scope(b);
  await denied(() => command(draft.id, cancelled.record.revision), /HR_RESOURCE_OUTSIDE_SECTOR|HR_PERSON_OUTSIDE/);
  await scope(a, cs);
  await denied(() => command(draft.id, cancelled.record.revision), /HR_ACCESS_DENIED|WORKSPACE_ACCESS_DENIED|HR_RESOURCE_OUTSIDE/);
  await db.exec('RESET ROLE');
  await db.query("update public.profiles set permissions=permissions||'{\"approve_vacations\":false}'::jsonb where id=$1", [a]);
  await scope();
  await denied(() => command(draft.id, draft.revision, requestId), /HR_APPROVAL_PERMISSION_REQUIRED|HR_COMMAND_DENIED/);
  await db.exec('RESET ROLE');
  eq(await scalar('select count(*)::int from public.hr_vacation_ledger'), baselineLedger, 'all visual operations preserve the HR ledger');
  const retained = await scalar("select md5(jsonb_agg(to_jsonb(v) order by id)::text) from public.hr_vacation_requests v");
  await db.exec(rollback);
  eq(await scalar("select md5(jsonb_agg(to_jsonb(v) order by id)::text) from public.hr_vacation_requests v"), retained, 'rollback preserves records and emergency history');
  await db.exec(migration); await db.exec(migration);
  eq(await scalar("select md5(jsonb_agg(to_jsonb(v) order by id)::text) from public.hr_vacation_requests v"), retained, 'reapplication preserves records');
  console.log('VISUAL_VACATION_APPROVAL_OK', checks, 'checks; no production records used');
  if (globalThis.__PEOPLE_AFTER_VISUAL_TESTS) await globalThis.__PEOPLE_AFTER_VISUAL_TESTS(db, { uid, lsm, cs, rh, a, b, pa, pb });
};
await import('../people-supervisors/operational.mjs');
