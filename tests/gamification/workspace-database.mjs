import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Disposable PostgreSQL, synthetic identities/rows, no network or live writes.
const db = new PGlite();
const source = await readFile(
  'supabase/migrations/20260928035150_collection_work_teams.sql',
  'utf8',
);
const helper = source.match(
  /CREATE FUNCTION public\.gamification_quantity_v1[\s\S]*?\$fn\$;/,
)[0];
const original = source
  .match(
    /CREATE FUNCTION public\.get_gamification_production_v1[\s\S]*?\$fn\$;/,
  )[0]
  .replace(
    /(FROM|JOIN) public\.(profiles|production_entries|production_collection_events|manual_production_records|collection_work_teams)\b/g,
    '$1 sector_workspace.$2',
  );
const migration = await readFile(
  'supabase/migrations/20261012001013_gamification_workspace_row_compatibility.sql',
  'utf8',
);
const rollback = await readFile(
  'supabase/rollbacks/20261012001013_gamification_workspace_row_compatibility.sql',
  'utf8',
);
const performanceMigration = await readFile(
  'supabase/migrations/20261012002523_gamification_indexed_event_attribution.sql',
  'utf8',
);
const performanceRollback = await readFile(
  'supabase/rollbacks/20261012002523_gamification_indexed_event_attribution.sql',
  'utf8',
);
let checks = 0;
const ok = (value, label) => {
  assert.ok(value, label);
  checks++;
};
async function denied(query, code) {
  await assert.rejects(db.query(query), (error) => error.code === code);
  checks++;
}
async function scope(sector, user = '00000000-0000-4000-8000-000000000001') {
  await db.exec(
    `RESET ROLE; SET ROLE authenticated; SELECT set_config('test.sector','${sector}',false),set_config('test.user','${user}',false);`,
  );
}
const read = async (from = '2026-09-01', to = '2026-10-01') =>
  (
    await db.query(
      'SELECT public.get_gamification_production_v1($1::date,$2::date) AS result',
      [from, to],
    )
  ).rows[0].result;
try {
  await db.exec(`
    CREATE ROLE authenticated; CREATE ROLE anon; CREATE SCHEMA auth; CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.user',true),'')::uuid $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY, active boolean);
    INSERT INTO public.profiles VALUES ('00000000-0000-4000-8000-000000000001',true),('00000000-0000-4000-8000-000000000002',false);
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT $1='view_dashboards' AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active) $$;
    CREATE TABLE public.production_entries(id uuid DEFAULT gen_random_uuid(), sector text, date date, cell text, shift text, created_at timestamptz DEFAULT now(), client_event_id text, operator_id uuid, operator_name_snapshot text, operator text, approval_status text DEFAULT 'valid', metric_unit text, unit_of_measure text, sheet_count numeric, edge_meters numeric, covers_quantity numeric, pieces_quantity numeric, produced integer);
    CREATE TABLE public.production_collection_events(client_event_id text,operator_session_id uuid,sector text);
    CREATE TABLE public.manual_production_records(id uuid,production_entry_id uuid,metadata jsonb,created_at timestamptz,sector text);
    CREATE TABLE public.collection_work_teams(id uuid,operator_session_id uuid,cell_name text,leader_operator_id uuid,member_ids uuid[],members jsonb,cell_id uuid,machine_name text,shift text,started_at timestamptz,expires_at timestamptz,ended_at timestamptz,sector text);
    ALTER TABLE public.production_entries ENABLE ROW LEVEL SECURITY;
    CREATE POLICY scoped_entries ON public.production_entries FOR SELECT TO authenticated USING (sector=current_setting('test.sector',true));
    GRANT USAGE ON SCHEMA public,auth,sector_workspace TO authenticated;
    GRANT SELECT ON ALL TABLES IN SCHEMA public TO authenticated;
    CREATE VIEW sector_workspace.profiles WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.profiles;
    CREATE VIEW sector_workspace.production_entries WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.production_entries WHERE sector=current_setting('test.sector',true);
    CREATE VIEW sector_workspace.production_collection_events WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.production_collection_events WHERE sector=current_setting('test.sector',true);
    CREATE VIEW sector_workspace.manual_production_records WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.manual_production_records WHERE sector=current_setting('test.sector',true);
    CREATE VIEW sector_workspace.collection_work_teams WITH (security_invoker=true,security_barrier=true) AS SELECT * FROM public.collection_work_teams WHERE sector=current_setting('test.sector',true);
    GRANT SELECT ON ALL TABLES IN SCHEMA sector_workspace TO authenticated;
    INSERT INTO public.production_entries(sector,date,cell,metric_unit,produced) SELECT 'LSM','2026-09-28','Corte','pieces',1 FROM generate_series(1,2001);
    INSERT INTO public.production_entries(sector,date,cell,metric_unit,produced,edge_meters) VALUES('LSM','2026-09-28','Bordo','meters',12,12.75);
    INSERT INTO public.production_entries(sector,date,cell,metric_unit,produced) VALUES('CS','2026-09-28','Corte','pieces',9999),('LSM','2026-10-01','Corte','pieces',800),('LSM','2026-09-28','Corte','pieces',300);
    UPDATE public.production_entries SET approval_status='rejected' WHERE produced=300;
    INSERT INTO public.production_entries(sector,date,cell,metric_unit,produced,operator_id,client_event_id) VALUES('LSM','2026-09-28','Corte','pieces',50,'00000000-0000-4000-8000-000000000010','duo');
    INSERT INTO public.production_collection_events VALUES('duo','00000000-0000-4000-8000-000000000020','LSM');
    INSERT INTO public.collection_work_teams(id,operator_session_id,cell_name,leader_operator_id,member_ids,members,cell_id,machine_name,shift,started_at,expires_at,sector) VALUES('00000000-0000-4000-8000-000000000030','00000000-0000-4000-8000-000000000020','Corte','00000000-0000-4000-8000-000000000010',ARRAY['00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011']::uuid[],'[{"operator_id":"00000000-0000-4000-8000-000000000010","name":"Pessoa A"},{"operator_id":"00000000-0000-4000-8000-000000000011","name":"Pessoa B"}]','00000000-0000-4000-8000-000000000040','Serra','1º Turno',now(),now()+interval '1 hour','LSM');
  `);
  await db.exec(`
    INSERT INTO public.production_entries(id,sector,date,cell,metric_unit,produced,operator_id,client_event_id) VALUES
      ('00000000-0000-4000-8000-000000000090','LSM','2026-09-28','Corte','pieces',70,'00000000-0000-4000-8000-000000000010','manual'),
      ('00000000-0000-4000-8000-000000000091','LSM','2026-09-28','Corte','pieces',9,'00000000-0000-4000-8000-000000000010','precedence'),
      ('00000000-0000-4000-8000-000000000092','LSM','2026-09-28','Corte','pieces',60,'00000000-0000-4000-8000-000000000010','trio');
    INSERT INTO public.manual_production_records(id,production_entry_id,metadata,created_at,sector) VALUES
      (gen_random_uuid(),'00000000-0000-4000-8000-000000000090','{"operator_session_id":"00000000-0000-4000-8000-000000000020"}',now(),'LSM'),
      (gen_random_uuid(),'00000000-0000-4000-8000-000000000091','{"operator_session_id":"00000000-0000-4000-8000-000000000020"}',now(),'LSM');
    INSERT INTO public.production_collection_events VALUES('precedence','00000000-0000-4000-8000-000000000099','LSM'),('trio','00000000-0000-4000-8000-000000000021','LSM');
    INSERT INTO public.collection_work_teams(id,operator_session_id,cell_name,leader_operator_id,member_ids,members,cell_id,expires_at,ended_at,sector) VALUES
      (gen_random_uuid(),'00000000-0000-4000-8000-000000000021','Corte','00000000-0000-4000-8000-000000000010',ARRAY['00000000-0000-4000-8000-000000000010','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000012']::uuid[],'[]',gen_random_uuid(),now()-interval '1 hour',now()-interval '2 hours','LSM');
  `);
  await db.exec(
    helper +
      original +
      `REVOKE ALL ON FUNCTION public.get_gamification_production_v1(date,date) FROM PUBLIC,anon; GRANT EXECUTE ON FUNCTION public.get_gamification_production_v1(date,date) TO authenticated;`,
  );
  const fingerprint = (
    await db.query(
      "SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS hash",
    )
  ).rows[0].hash;
  await scope('LSM');
  await denied(
    "SELECT public.get_gamification_production_v1('2026-09-01','2026-10-01')",
    '42883',
  );
  await db.exec('RESET ROLE');
  await db.exec(migration);
  await db.exec(migration);
  await scope('LSM');
  const baseline = await read();
  await db.exec('RESET ROLE');
  const compatibleHash = (
    await db.query(
      "SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS hash",
    )
  ).rows[0].hash;
  await db.exec(performanceMigration);
  await db.exec(performanceMigration);
  await scope('LSM');
  const lsm = await read();
  ok(
    JSON.stringify(lsm.groups) === JSON.stringify(baseline.groups),
    'optimized query preserves every group quantity and attribution',
  );
  ok(
    lsm.attribution_policy === 'equal_share_v1',
    'attribution contract preserved',
  );
  ok(
    lsm.groups
      .filter((g) => g.unit === 'pieces')
      .reduce((s, g) => s + Number(g.quantity), 0) === 2190,
    'all 2001 rows counted, rejected and next month excluded',
  );
  ok(
    lsm.groups.find((g) => g.unit === 'meters').quantity === 12.75,
    'decimal measurement preserved without mixing units',
  );
  ok(
    lsm.groups.find((g) => g.member_ids.length === 2).quantity === 120,
    'scan and manual production credited once to the duo',
  );
  ok(
    lsm.groups.find((g) => g.member_ids.length === 1).quantity === 9,
    'event session takes precedence over manual metadata',
  );
  ok(
    lsm.groups.find((g) => g.member_ids.length === 3).quantity === 60,
    'expired and ended trio keeps historical attribution',
  );
  ok(lsm.active_teams.length === 1, 'authorized team visible');
  ok(
    (await read('2026-11-01', '2026-12-01')).groups.length === 0,
    'empty month succeeds without fabricated groups',
  );
  await scope('CS');
  const cs = await read();
  ok(
    cs.groups.length === 1 && cs.groups[0].quantity === 9999,
    'same cell name in another sector remains isolated',
  );
  ok(cs.active_teams.length === 0, 'team in LSM never appears in CS');
  await denied(
    "SELECT public.get_gamification_production_v1('2026-09-01','2026-10-03')",
    '22023',
  );
  await scope('LSM', '00000000-0000-4000-8000-000000000002');
  await denied(
    "SELECT public.get_gamification_production_v1('2026-09-01','2026-10-01')",
    '42501',
  );
  await db.exec('RESET ROLE; SET ROLE anon');
  await denied(
    "SELECT public.get_gamification_production_v1('2026-09-01','2026-10-01')",
    '42501',
  );
  await db.exec('RESET ROLE');
  const security = (
    await db.query(
      "SELECT prosecdef,proconfig FROM pg_proc WHERE oid='public.get_gamification_production_v1(date,date)'::regprocedure",
    )
  ).rows[0];
  ok(
    !security.prosecdef &&
      security.proconfig.includes('search_path=pg_catalog'),
    'security invoker/search path retained',
  );
  await db.exec(performanceRollback);
  ok(
    (
      await db.query(
        "SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS hash",
      )
    ).rows[0].hash === compatibleHash,
    'performance rollback restores the exact compatible definition',
  );
  await db.exec(rollback);
  ok(
    (
      await db.query(
        "SELECT md5(pg_get_functiondef('public.get_gamification_production_v1(date,date)'::regprocedure)) AS hash",
      )
    ).rows[0].hash === fingerprint,
    'rollback restores exact original definition',
  );
  await db.exec(migration);
  await db.exec(performanceMigration);
  await scope('LSM');
  ok((await read()).groups.length === 5, 'reapply works');
  console.log(
    JSON.stringify({
      ok: true,
      checks,
      engine: 'isolated PGlite PostgreSQL',
      productionDataCopied: false,
    }),
  );
} finally {
  await db.close();
}
