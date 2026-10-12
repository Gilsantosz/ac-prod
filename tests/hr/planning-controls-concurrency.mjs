import assert from 'node:assert/strict';

/** Invoked only by the isolated PostgreSQL17 fixture runner; never a product URL. */
export async function testPlanningControlsConcurrency(owner, { uid, lsm, rh, workbookId }, makeClient) {
  const a = makeClient(), b = makeClient();
  let checks = 0, sequence = 98500;
  const equal = (actual, expected) => { assert.deepEqual(actual, expected); checks++; };
  const scalar = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  const scope = async (db, actor = rh) => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.headers',$2,false)",
      [actor, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${lsm}` })]);
    await db.exec('SET ROLE authenticated');
  };
  const current = db => scalar(db, 'SELECT public.get_hr_lsm_source_v1(false)');
  const update = (db, revision, patch, rid = uid(++sequence)) => scalar(db,
    'SELECT public.update_hr_lsm_planning_v1($1,$2,$3,$4,$5,$6,$7)',
    [rid, workbookId, revision, 'capacity', 1, JSON.stringify(patch), null]);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const settled = promise => promise.then(result => ({ result }), error => ({ error }));
  await scope(a); await scope(b); await scope(owner);
  const before = await current(owner);
  await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/workspace/'||$1,0))", [lsm]);
  const started = Date.now(), waitingId = uid(++sequence);
  const waiting = settled(update(b, before.revision, { oee: 0.75 }, waitingId));
  const committed = await update(a, before.revision, { oee: 0.8 });
  await sleep(350); await a.exec('COMMIT');
  const outcome = await waiting;
  equal(/HR_STALE_REVISION/.test(outcome.error?.message || ''), true);
  equal(Date.now() - started >= 300, true);
  equal(committed.record.revision, before.revision + 1);
  equal((await current(owner)).data.capacity[0].oee, 0.8);
  await owner.exec('RESET ROLE');
  equal(await scalar(owner, 'SELECT count(*)::int FROM private.hr_command_receipts WHERE request_id=$1', [waitingId]), 0);
  const actor = uid(98400);
  const permissions = { manage_hr_records: true, view_people_capacity: true, manage_people_schedules: true };
  await owner.query("INSERT INTO public.profiles(id,name,role,active,permissions,allowed_cells) VALUES($1,'Synthetic planning editor','manager',true,$2,ARRAY['Corte'])", [actor, JSON.stringify(permissions)]);
  await owner.query('INSERT INTO public.sector_profiles VALUES($1,$2)', [lsm, actor]);
  await scope(owner); await scope(b, actor);
  const source = await current(b), replayId = uid(++sequence), replayPatch = { oee: 0.7 };
  const saved = await update(b, source.revision, replayPatch, replayId);
  equal((await update(b, source.revision, replayPatch, replayId)).record.revision, saved.record.revision);
  await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/request/'||$1||'/'||$2,0))", [actor, replayId]);
  const revokedStart = Date.now(), replayWaiting = settled(update(b, source.revision, replayPatch, replayId));
  await sleep(100);
  await owner.exec('RESET ROLE');
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2', [JSON.stringify({ ...permissions, manage_hr_records: false }), actor]);
  await sleep(250); await a.exec('COMMIT');
  const replayOutcome = await replayWaiting;
  equal(/HR_COMMAND_DENIED/.test(replayOutcome.error?.message || ''), true);
  equal(Date.now() - revokedStart >= 300, true);
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2', [JSON.stringify(permissions), actor]);
  await scope(owner);
  const afterReplay = await current(owner), newId = uid(++sequence);
  await a.exec('BEGIN');
  await a.query("SELECT pg_advisory_xact_lock(hashtextextended('hr/workspace/'||$1,0))", [lsm]);
  const revocationStarted = Date.now(), revokedWaiting = settled(update(b, afterReplay.revision, { oee: 0.6 }, newId));
  await sleep(100); await owner.exec('RESET ROLE');
  await owner.query('UPDATE public.profiles SET permissions=$1 WHERE id=$2', [JSON.stringify({ ...permissions, manage_hr_records: false }), actor]);
  await sleep(250); await a.exec('COMMIT');
  const revokedOutcome = await revokedWaiting;
  equal(/HR_COMMAND_DENIED/.test(revokedOutcome.error?.message || ''), true);
  equal(Date.now() - revocationStarted >= 300, true);
  equal(await scalar(owner, 'SELECT count(*)::int FROM private.hr_command_receipts WHERE request_id=$1', [newId]), 0);
  await scope(owner);
  equal((await current(owner)).revision, afterReplay.revision);
  equal((await current(owner)).data.capacity[0].oee, 0.7);
  console.log(`HR_PLANNING_CONCURRENCY_OK ${checks} assertions; independent sessions; optimistic edits and authorization revocation after request/workspace waits`);
  return checks;
}
