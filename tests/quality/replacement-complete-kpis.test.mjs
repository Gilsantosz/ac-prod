import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
const scalar = async sql => Object.values((await db.query(sql)).rows[0])[0];
const kpis = () => scalar('SELECT public.get_replacement_kpis_v1()');
try {
  await db.exec(`CREATE ROLE authenticated; CREATE ROLE anon; CREATE ROLE service_role;
    CREATE TABLE public.replacement_orders(id bigint PRIMARY KEY, sector text, cell text, status text, created_at timestamptz, completed_at timestamptz);
    ALTER TABLE public.replacement_orders ENABLE ROW LEVEL SECURITY;
    CREATE POLICY scoped_read ON public.replacement_orders FOR SELECT TO authenticated USING (
      current_setting('test.allowed',true)='true' AND sector=current_setting('test.sector',true)
      AND cell=current_setting('test.cell',true));
    GRANT SELECT ON public.replacement_orders TO authenticated;
    SELECT set_config('test.allowed','true',false),set_config('test.sector','LSM',false),set_config('test.cell','Corte',false);
    INSERT INTO public.replacement_orders SELECT n,'LSM','Corte','requested',now()-interval '25 hours',NULL FROM generate_series(1,2250)n;
    INSERT INTO public.replacement_orders SELECT n,'LSM','Corte','completed',now()-interval '10 days',now()-interval '10 days'+interval '2 hours' FROM generate_series(2251,2630)n;
    INSERT INTO public.replacement_orders VALUES
     (2631,'LSM','Corte','Finalizada',now()-interval '4 days',now()-interval '4 days'+interval '6 hours'),
     (2632,'LSM','Corte','cancelled',now(),NULL), (2633,'LSM','Corte','Cancelada',now(),NULL),
     (2634,'LSM','Corte','approved',now(),NULL), (2635,'LSM','Corte','under_review',now(),NULL),
     (2636,'LSM','Corte','released',now(),NULL), (2637,'LSM','Corte','in_production',now(),NULL),
     (2638,'LSM','Corte','Reposição em produção',now(),NULL), (2639,'LSM','Corte','Reposição solicitada',now(),NULL),
     (2640,'CS','Corte','completed',now(),now()), (2641,'LSM','Bordo','completed',now(),now());`);
  const before = await scalar('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r');
  await db.exec(await readFile(new URL('../../supabase/migrations/20261020153857_replacement_complete_kpis.sql', import.meta.url), 'utf8'));
  eq(await scalar("SELECT prosecdef FROM pg_proc WHERE oid='public.get_replacement_kpis_v1()'::regprocedure"), false);
  eq(await scalar("SELECT provolatile FROM pg_proc WHERE oid='public.get_replacement_kpis_v1()'::regprocedure"), 's');
  await db.exec('SET ROLE authenticated');
  const data = await kpis();
  eq({ ...data, as_of: 'confirmed' }, { version: 1, complete: true, as_of: 'confirmed', total: 2639,
    requested: 2251, underReview: 1, approved: 1, released: 1, inProduction: 2,
    completed: 381, cancelled: 2, active: 2256, closed: 383, delayed: 2250, completedHours: 766, avgHours: 2 });
  eq(Number.isFinite(Date.parse(data.as_of)), true);
  // History remains present whether other pieces in the same lot are pending or complete.
  eq(data.completed, 381);
  await db.exec("SELECT set_config('test.sector','CS',false)");
  eq((await kpis()).completed, 1); eq((await kpis()).requested, 0);
  await db.exec("SELECT set_config('test.sector','LSM',false),set_config('test.cell','Bordo',false)");
  eq((await kpis()).total, 1);
  await db.exec("SELECT set_config('test.allowed','false',false)");
  eq((await kpis()).total, 0);
  await db.exec('RESET ROLE; SET ROLE anon');
  await assert.rejects(kpis(), /permission denied/); checks++;
  await db.exec('RESET ROLE; SET ROLE service_role');
  await assert.rejects(kpis(), /permission denied/); checks++;
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r'), before);
  console.log(JSON.stringify({ passed: true, checks, isolatedPostgreSQL: true, productionMutations: 0 }));
} catch (error) {
  console.error(JSON.stringify({ passed: false, checks, message: error.message, where: error.where }));
  process.exitCode = 1;
} finally { await db.close(); }
