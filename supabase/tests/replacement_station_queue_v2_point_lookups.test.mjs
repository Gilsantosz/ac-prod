import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// The 20261209 rewrite of get_replacement_station_queue_v2 only changes how the
// released pieces are read (point lookups instead of a set join over the sector
// views). Every station payload must stay identical to the previous source.
const fixture = name => readFile(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const db = new PGlite();
let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const one = async sql => (await db.query(sql)).rows[0];
const exec = sql => db.exec(sql);
const OLD_HASH = '57372469e411f2939c019f3f76fc3e90';
const NEW_HASH = 'c8ac717cadd022fbba1f8bb16b83c6bc';
const hash = async () => (await one("select md5(pg_get_functiondef('public.get_replacement_station_queue_v2(text,text)'::regprocedure)) h")).h;
const migration = await readFile(new URL('../migrations/20261209220000_replacement_station_queue_v2_point_lookups.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../rollbacks/20261209220000_replacement_station_queue_v2_point_lookups.sql', import.meta.url), 'utf8');
const v4 = await readFile(new URL('../migrations/20261030010949_replacement_station_queue_paging_v4.sql', import.meta.url), 'utf8');
const baseline = await fixture('get_replacement_station_queue_v2-20261030-baseline.sql');

// open_seconds depends on the clock of each call; everything else must match.
const strip = value => JSON.parse(JSON.stringify(value, (key, item) => (key === 'open_seconds' ? undefined : item)));
const queue = async name => strip((await one(`select public.${name}('fixture-token','fixture-device') result`)).result);
const compare = async label => {
  const reference = await queue('station_queue_v2_reference');
  const current = await queue('get_replacement_station_queue_v2');
  eq(current, reference, label);
  return current;
};

try {
  await exec(await fixture('replacement_station_queue_schema.sql'));
  for (const name of ['normalize_replacement_step_code', 'private-validate_replacement_operator_session_v2', 'get_replacement_station_queue_v2', 'get_replacement_station_queue_v3']) await exec(await fixture(`${name}-20261030-baseline.sql`));
  await exec(`revoke all on function public.get_replacement_station_queue_v2(text,text), public.get_replacement_station_queue_v3(text,text) from public,anon;
    grant execute on function public.get_replacement_station_queue_v2(text,text), public.get_replacement_station_queue_v3(text,text) to service_role,authenticated;`);
  await exec(v4);
  await exec(baseline.replace('FUNCTION public.get_replacement_station_queue_v2(', 'FUNCTION public.station_queue_v2_reference('));
  eq(await hash(), OLD_HASH, 'production v2 source before the rewrite');

  // 320 released/in-production orders exercising every branch of the old query.
  await exec(`
    insert into public.production_pieces(id,piece_code,piece_name,traceability_code,piece_uid,route_steps,completed_steps,is_replacement,status,sector_id,material,width,height,length)
    select ('70000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'ORIG.'||i,'Original '||i,'7'||lpad(i::text,7,'0'),'UIDO.'||i,
      case i%6 when 0 then array['cut','edge','packaging'] when 1 then array['Corte','Borda'] when 2 then array['edge','cut']
        when 3 then array['cut',null,'edge'] when 4 then array['','cut'] else array[]::text[] end,
      array[]::text[],false,'replacement_requested',case when i%31=0 then 'CS' else 'LSM' end,'MDF',100+i,200,300
    from generate_series(1,320) i;
    insert into public.production_pieces(id,piece_code,piece_name,traceability_code,piece_uid,route_steps,completed_steps,is_replacement,status,sector_id,description,color,thickness)
    select ('80000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'SUB.'||i,'Substituta '||i,
      case when i%8=0 then null else '8'||lpad(i::text,7,'0') end,'UIDS.'||i,
      case when i%7=0 then null else case i%6 when 0 then array['cut','edge','packaging'] when 1 then array['Corte','Borda'] when 2 then array['edge','cut']
        when 3 then array['cut',null,'edge'] when 4 then array['','cut'] else array[]::text[] end end,
      case i%4 when 0 then array['cut'] when 1 then array['Corte'] when 2 then null else array[]::text[] end,
      case when i%13=0 then false when i%17=0 then null else true end,
      case i%10 when 0 then 'completed' when 1 then 'cancelled' when 2 then null else 'in_progress' end,
      case when i%29=0 then 'CS' else 'LSM' end,'Peça '||i,'Branco',18
    from generate_series(1,320) i;
    insert into public.replacement_orders(id,original_piece_id,replacement_piece_id,replacement_barcode,replacement_code,status,reason,priority,created_at,general_lot_code,lot_code,order_number,customer_name,environment_name,sector_id)
    select ('90000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,('70000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
      case when i%37=0 then null else ('80000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid end,
      case when i%5=0 then 'BAR.'||i else null end,'LOTE.'||i,
      case when i%19=0 then 'requested' when i%2=0 then 'released' else 'in_production' end,'Lascado',
      case when i%11=0 then 'critical' when i%5=0 then 'high' else 'normal' end,
      '2026-12-09T12:00:00Z'::timestamptz-i*interval'1 second','16001','L'||i,'2048','Cliente','Cozinha',
      case when i%23=0 then 'CS' else 'LSM' end
    from generate_series(1,320) i;
    insert into public.production_stage_readings(id,piece_id,event_type,step_name,created_at,operator_name_snapshot,machine_name,machine_id,sector_id)
    select ('a0000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,('80000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,
      case when i%12=0 then 'collection' else 'replacement_approval' end,
      case when i%2=0 then 'cut' else 'Corte' end,
      case when i%15=0 then now()-interval'3 days' else now()+interval'1 day'+i*interval'1 second' end,
      'Operador','Posto',case when i%9=0 then '00000000-0000-4000-8000-0000000000ff'::uuid else '00000000-0000-4000-8000-000000000004'::uuid end,
      case when i%41=0 then 'CS' else 'LSM' end
    from generate_series(3,320,3) i;`);

  const before = await compare('reference copy matches before the rewrite');
  eq(before.available.length > 30, true, 'large released queue is exercised');
  eq(before.on_way.length > 20, true, 'on-way queue is exercised');
  eq(before.completed.length > 20, true, 'completed queue is exercised');

  await exec(migration);
  eq(await hash(), NEW_HASH, 'rewritten source');
  const after = await compare('same payload with 320 released orders');
  eq(after.summary, before.summary, 'same counts');
  eq((await one("select (select proacl::text from pg_proc where oid='public.get_replacement_station_queue_v2(text,text)'::regprocedure) acl")).acl,
    '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}', 'grants preserved');
  const paged = strip((await one("select public.get_replacement_station_queue_v4('fixture-token','fixture-device',50,0,null,'all') result")).result);
  eq([paged.available, paged.on_way, paged.completed], [before.available, before.on_way, before.completed], 'v4 station endpoint unchanged');

  for (const [label, mutation] of [
    ['foreign-sector replacement piece hidden', "update public.production_pieces set sector_id='CS' where piece_code in ('SUB.30','SUB.33')"],
    ['foreign-sector original piece hidden', "update public.production_pieces set sector_id='CS' where piece_code in ('ORIG.36','ORIG.39')"],
    ['foreign-sector order hidden', "update public.replacement_orders set sector_id='CS' where replacement_code in ('LOTE.42','LOTE.45')"],
    ['progress moves pieces between groups', "update public.production_pieces set completed_steps=array['edge'] where piece_code like 'SUB.%' and piece_code like '%2'"],
    ['restricted to the session machine', "update public.operator_sessions set machine_id='00000000-0000-4000-8000-0000000000ff'"],
    ['other station', "update public.operator_sessions set cell_name_snapshot='Borda'"],
    ['localized station', "update public.operator_sessions set cell_name_snapshot='Corte', machine_id=null"],
  ]) {
    await exec(mutation);
    await compare(label);
  }

  await exec(migration);
  eq(await hash(), NEW_HASH, 'idempotent reapply');
  await compare('payload after reapply');

  await exec(rollback);
  eq(await hash(), OLD_HASH, 'rollback restores the exact previous source');
  await compare('payload after rollback');
  await exec(migration);
  eq(await hash(), NEW_HASH, 'reapply after rollback');

  await exec(baseline.replace('declare', 'declare\n  -- drift'));
  await assert.rejects(exec(migration), /REPLACEMENT_STATION_QUEUE_V2_SOURCE_DRIFT/); checks++;
  await exec('rollback');
  await assert.rejects(exec(rollback), /REPLACEMENT_STATION_QUEUE_V2_ROLLBACK_DRIFT/); checks++;
  await exec('rollback');
  eq([OLD_HASH, NEW_HASH].includes(await hash()), false, 'drifted source left untouched');
  console.log(JSON.stringify({ checks, success: true }));
} finally { await db.close(); }
