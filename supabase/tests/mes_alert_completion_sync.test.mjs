import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../', import.meta.url);
const migrationName = (await readdir(new URL('migrations/', root))).find(name => name.endsWith('_mes_alert_completion_sync.sql'));
assert.ok(migrationName, 'MES completion reconciliation migration exists');
const migration = await readFile(new URL(`migrations/${migrationName}`, root), 'utf8');
const rollback = await readFile(new URL(`rollbacks/${migrationName}`, root), 'utf8');
const db = new PGlite();
const sector = '10000000-0000-0000-0000-000000000001';
const foreignSector = '10000000-0000-0000-0000-000000000002';
const id = value => `20000000-0000-0000-0000-${String(value).padStart(12, '0')}`;
const groupLot = id(800001);
const groupBatch = id(800002);
let checks = 0;
const check = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

await db.exec(`
  CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
  CREATE SCHEMA private; CREATE SCHEMA cron;
  CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,PRIMARY KEY(relation_name,resource_id));
  CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,current_stage text,status text,is_active boolean,manual_joinery boolean,lot_id uuid,pcp_import_batch_id uuid);
  CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,status text);
  CREATE TABLE public.production_lots(id uuid PRIMARY KEY,status text,pcp_import_batch_id uuid);
  CREATE TABLE public.alert_logs(id uuid PRIMARY KEY,signature text UNIQUE,source text DEFAULT 'mes_diagnostic',resolved boolean DEFAULT false,
    message text,metadata jsonb,condition_active boolean DEFAULT true,resolved_at timestamptz,resolved_by uuid,resolution_source text,resolution_note text,updated_at timestamptz);
  CREATE TABLE cron.job(jobid bigserial PRIMARY KEY,jobname text UNIQUE,schedule text,command text);
  CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS $body$
    INSERT INTO cron.job(jobname,schedule,command) VALUES($1,$2,$3)
    ON CONFLICT(jobname) DO UPDATE SET schedule=EXCLUDED.schedule,command=EXCLUDED.command RETURNING jobid
  $body$;
  CREATE FUNCTION cron.unschedule(bigint) RETURNS boolean LANGUAGE sql AS $body$
    WITH removed AS(DELETE FROM cron.job WHERE jobid=$1 RETURNING *) SELECT EXISTS(SELECT 1 FROM removed)
  $body$;
`);
await db.exec(migration);
const one = async (sql, params = []) => (await db.query(sql, params)).rows[0];
const sync = async (limit = 250) => (await one('SELECT private.reconcile_mes_completion_alerts_v1($1) AS result', [limit])).result;
const own = (table, resource, owner = sector) => db.query('INSERT INTO private.ws_ownership VALUES($1,$2,$3)', [table, resource, owner]);
const piece = async (n, data = {}, owner = sector) => {
  await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4,$5,$6,$7)', [id(n), data.stage ?? 'joinery', data.status ?? 'planned', data.active ?? true, data.manual ?? true,
    data.lot === undefined ? groupLot : data.lot, data.batch === undefined ? groupBatch : data.batch]);
  if (owner) await own('production_pieces', id(n), owner);
  return id(n);
};
const alert = async (n, family, metadata, extra = {}, owner = sector) => {
  if (family === 'stuck_pieces_group') metadata = { client_lot_id: groupLot, general_lot_id: groupBatch, ...metadata };
  await db.query('INSERT INTO public.alert_logs(id,signature,metadata,message,resolved,resolution_source,source) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id(n), `${family}:test:${n}:joinery`, JSON.stringify(metadata), extra.message ?? '2 peça(s) retida(s)', extra.resolved ?? false, extra.resolution ?? null, extra.source ?? 'mes_diagnostic']);
  if (owner) await own('alert_logs', id(n), owner);
  return id(n);
};
const get = n => one('SELECT * FROM public.alert_logs WHERE id=$1', [id(n)]);
const reset = async () => {
  await db.exec(`TRUNCATE public.alert_logs,public.production_pieces,public.replacement_orders,public.production_lots,private.ws_ownership;
    UPDATE private.mes_alert_completion_sync_state_v1 SET last_alert_id=NULL,checked_at=NULL;`);
  await db.query('INSERT INTO public.production_lots VALUES($1,$2,$3)', [groupLot, 'in_progress', groupBatch]);
  await own('production_lots', groupLot);
};

try {
  check((await one("SELECT schedule,command FROM cron.job WHERE jobname='mes-alert-completion-sync-v1'")).schedule, '* * * * *', 'background reconciliation runs every minute');
  check((await one("SELECT command FROM cron.job WHERE jobname='mes-alert-completion-sync-v1'")).command,
    "SET statement_timeout='8s'; SET lock_timeout='1s'; SELECT private.reconcile_mes_completion_alerts_v1(250);", 'only this background session sets time and lock limits before calling reconciliation');
  for (const role of ['anon', 'authenticated', 'service_role']) {
    check((await one("SELECT has_function_privilege($1,'private.reconcile_mes_completion_alerts_v1(integer)','EXECUTE') AS allowed", [role])).allowed, false, `${role} cannot invoke privileged reconciliation`);
    check((await one("SELECT has_table_privilege($1,'private.mes_alert_completion_sync_state_v1','SELECT') AS allowed", [role])).allowed, false, `${role} cannot read reconciliation cursor`);
  }

  await reset();
  // A finished member and one advanced to a different stage no longer satisfy the retained-stage condition.
  await piece(1, { status: 'completed' }); await piece(2, { stage: 'packing' });
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1), id(2)], stage: 'joinery' });
  check(await sync(), { scanned: 1, resolved: 1, updated: 0, busy: false }, 'all cleared members resolve their existing group');
  const cleared = await get(101);
  check([cleared.resolved, cleared.condition_active, cleared.resolution_source, cleared.resolved_by], [true, false, 'automatic', null], 'automatic closure records evidence without attributing an operator');
  check(Boolean(cleared.resolved_at && cleared.resolution_note), true, 'automatic closure retains written history');
  check((await sync()).resolved, 0, 'reconciliation is idempotent after closing');

  await reset();
  await piece(1, { status: 'completed' }); await piece(2); await piece(3, { stage: 'packing' });
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1), id(2), id(3)], stage: 'joinery', context: 'preserved' }, { message: '3 peça(s) retida(s) na marcenaria' });
  check(await sync(), { scanned: 1, resolved: 0, updated: 1, busy: false }, 'partial group updates without hiding the remaining condition');
  const partial = await get(101);
  check(partial.metadata.piece_ids, [id(2)], 'only currently retained members remain');
  check([partial.metadata.piece_count, partial.metadata.count, partial.message], [1, 1, '1 peça(s) retida(s) na marcenaria'], 'visible counts follow canonical completion');
  check([partial.metadata.original_piece_ids, partial.metadata.context], [[id(1), id(2), id(3)], 'preserved'], 'original membership and unrelated context remain available');
  check((await sync()).updated, 0, 'stable active conditions do not produce redundant updates');
  await db.query("UPDATE public.production_pieces SET status='shipped' WHERE id=$1", [id(2)]);
  check((await sync()).resolved, 1, 'remaining group member completion closes the alert next cycle');

  await reset();
  await piece(1, { status: 'completed' }); await piece(2);
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery' });
  const beforeNewMember = await get(101);
  check((await sync()).resolved, 0, 'a new canonical member prevents closure of an outdated group snapshot');
  check(await get(101), beforeNewMember, 'new entrants leave existing details intact until the full diagnostic refreshes membership');
  await db.query("UPDATE public.production_pieces SET status='completed' WHERE id=$1", [id(2)]);
  check((await sync()).resolved, 1, 'a group closes after both original and newly entered members have cleared');

  await reset();
  await piece(1, { status: 'completed' }); await piece(2, {}, foreignSector);
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery' });
  check((await sync()).resolved, 1, 'an active member owned by another sector cannot block this sector group from closing');

  await reset();
  await piece(1, { status: 'completed' }); await piece(2, { batch: null });
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery' });
  check((await sync()).resolved, 0, 'new membership uses the canonical lot batch when the piece has no explicit batch');

  await reset();
  await piece(1, { status: 'completed' });
  await piece(2, { stage: 'packing' }); await piece(3, { lot: id(800003) }); await piece(4, { batch: id(800004) });
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery' });
  check((await sync()).resolved, 1, 'other stages, lots and batches do not keep the old group active');

  await reset();
  await piece(1, { status: 'completed' });
  await alert(101, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery', client_lot_id: 'no-lot' });
  await alert(102, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery', general_lot_id: 'no-batch' });
  await alert(103, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery', client_lot_id: id(999999) });
  await db.query('INSERT INTO public.production_lots VALUES($1,$2,$3)', [id(800003), 'completed', groupBatch]);
  await own('production_lots', id(800003), foreignSector);
  await alert(104, 'stuck_pieces_group', { piece_ids: [id(1)], stage: 'joinery', client_lot_id: id(800003) });
  const uncertainGroups = (await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows;
  check((await sync()).resolved, 0, 'avulso, missing batch, unknown lot and foreign lot groups stay conservative');
  check((await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows, uncertainGroups, 'uncertain group references preserve details and history');

  await reset();
  await piece(1, { active: false }); await piece(2, { status: 'cancelled' }); await piece(3, { manual: false }); await piece(4);
  for (let n = 1; n <= 4; n += 1) await alert(100 + n, 'pending_special_piece', { piece_id: id(n) });
  check((await sync()).resolved, 3, 'inactive, cancelled and no longer special pieces normalize automatically');
  check((await get(104)).resolved, false, 'open active special piece remains visible');

  await reset();
  await db.query('INSERT INTO public.replacement_orders VALUES($1,$2),($3,$4)', [id(1), 'completed', id(2), 'requested']);
  await own('replacement_orders', id(1)); await own('replacement_orders', id(2));
  await alert(101, 'pending_replacement', { replacement_order_id: id(1) });
  await alert(102, 'pending_replacement', { replacement_order_id: id(2) });
  check((await sync()).resolved, 1, 'completed replacement resolves while requested replacement stays active');
  check((await get(102)).resolved, false, 'requested replacement remains open');

  await reset();
  await db.query('INSERT INTO public.production_lots(id,status) VALUES($1,$2),($3,$4),($5,$6)', [id(1), 'completed', id(2), 'in_progress', id(3), 'blocked']);
  for (let n = 1; n <= 3; n += 1) await own('production_lots', id(n));
  await alert(101, 'late_lot', { lot_id: id(1) });
  await alert(102, 'blocked_lot', { client_lot_id: id(2) });
  await alert(103, 'blocked_lot', { lot_id: id(3) });
  await alert(104, 'late_lot', { lot_id: id(2) });
  check((await sync()).resolved, 2, 'completed lot and unblocked lot normalize their conditions');
  check([(await get(103)).resolved, (await get(104)).resolved], [false, false], 'blocked and late active lot conditions remain');

  await reset();
  await piece(1, { status: 'completed' });
  await alert(101, 'pending_special_piece', { piece_id: id(1) }, { resolved: true, resolution: 'manual' });
  await alert(102, 'collection_error', { piece_id: id(1) });
  await alert(103, 'pending_special_piece', { piece_id: id(1) }, { source: 'custom_rule' });
  const original = (await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows;
  check((await sync()).scanned, 0, 'manual resolved history, collection errors and other sources are outside this reconciliation');
  check((await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows, original, 'unrelated or manually resolved alerts remain byte-for-byte unchanged');

  await reset();
  await piece(1, { status: 'completed' }, foreignSector); await piece(2, { status: 'completed' }, null); await piece(3, { status: 'completed' });
  await alert(101, 'pending_special_piece', { piece_id: id(1) });
  await alert(102, 'pending_special_piece', { piece_id: id(2) });
  await alert(103, 'pending_special_piece', { piece_id: id(999) });
  await alert(104, 'pending_special_piece', { piece_id: 'invalid' });
  await alert(105, 'pending_special_piece', {});
  await alert(106, 'stuck_pieces_group', { piece_ids: [id(3), id(999)], stage: 'joinery' });
  await alert(107, 'stuck_pieces_group', { piece_ids: [id(3), id(1)], stage: 'joinery' });
  await alert(108, 'stuck_pieces_group', { piece_ids: ['invalid'], stage: 'joinery' });
  await alert(109, 'stuck_pieces_group', { piece_ids: [], stage: 'joinery' });
  await alert(110, 'stuck_pieces_group', { piece_ids: 'invalid', stage: 'joinery' });
  await alert(111, 'pending_special_piece', { piece_id: id(3) }, {}, null);
  await alert(112, 'stuck_pieces_group', { piece_ids: [null], stage: 'joinery' });
  const protectedAlerts = (await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows;
  check((await sync()).resolved, 0, 'missing, malformed, unowned or foreign references never prove completion');
  check((await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows, protectedAlerts, 'uncertain alerts preserve every field');

  await reset();
  for (let n = 1; n <= 5; n += 1) {
    await piece(n);
    await alert(100 + n, 'pending_special_piece', { piece_id: id(n) });
  }
  check((await sync(2)).scanned, 2, 'per-run limit bounds the work');
  check((await one('SELECT last_alert_id FROM private.mes_alert_completion_sync_state_v1')).last_alert_id, id(102), 'cursor advances after first page');
  await sync(2);
  check((await one('SELECT last_alert_id FROM private.mes_alert_completion_sync_state_v1')).last_alert_id, id(104), 'cursor reaches later active alerts');
  check((await sync(2)).scanned, 1, 'end page visits only remaining alert');
  await db.query("UPDATE public.production_pieces SET status='completed' WHERE id=$1", [id(1)]);
  check((await sync(2)).resolved, 1, 'cursor wraps so earlier ongoing alerts are checked again');
  await assert.rejects(sync(0), /MES_ALERT_SYNC_INVALID_LIMIT/); checks += 1;
  await assert.rejects(sync(1001), /MES_ALERT_SYNC_INVALID_LIMIT/); checks += 1;
  await assert.rejects(sync(null), /MES_ALERT_SYNC_INVALID_LIMIT/); checks += 1;

  const preserved = (await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows;
  await db.exec(rollback);
  check((await one("SELECT count(*)::integer AS count FROM cron.job WHERE jobname='mes-alert-completion-sync-v1'")).count, 0, 'rollback removes only this background schedule');
  check((await db.query('SELECT * FROM public.alert_logs ORDER BY id')).rows, preserved, 'rollback retains all operational alert history');
  check((await one("SELECT to_regprocedure('private.reconcile_mes_completion_alerts_v1(integer)')::text AS name")).name, null, 'rollback removes privileged reconciler');
  check((await one('SELECT count(*)::integer AS count FROM private.mes_alert_completion_sync_state_v1')).count, 1, 'rollback retains cursor for safe reapplication');
  await db.exec(migration);
  check((await one("SELECT count(*)::integer AS count FROM cron.job WHERE jobname='mes-alert-completion-sync-v1'")).count, 1, 'reapplication restores one schedule');
  console.log(`MES completion reconciliation: ${checks} checks passed (${fileURLToPath(new URL(`migrations/${migrationName}`, root))}).`);
} finally {
  await db.close();
}
