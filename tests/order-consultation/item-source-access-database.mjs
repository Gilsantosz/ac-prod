import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
let checks = 0;
const migrationPath = process.argv[2];
assert.ok(migrationPath, 'Pass the consultation item source migration path');
const check = async (name, fn) => { await fn(); checks++; console.log(`PASS ${name}`); };
const ids = async () => (await db.query('SELECT id FROM public.production_lot_items ORDER BY id')).rows.map(r => r.id);

try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth;
    GRANT USAGE ON SCHEMA auth TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT nullif(current_setting('test.actor', true), '')::uuid
    $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, active boolean, consultation boolean, global_access boolean);
    CREATE TABLE public.allowed_lots (actor uuid, lot_id uuid);
    INSERT INTO public.profiles VALUES
      ('00000000-0000-4000-8000-000000000001',true,true,false),
      ('00000000-0000-4000-8000-000000000002',true,false,false),
      ('00000000-0000-4000-8000-000000000003',false,true,false),
      ('00000000-0000-4000-8000-000000000004',true,false,false),
      ('00000000-0000-4000-8000-000000000005',true,true,true);
    INSERT INTO public.allowed_lots VALUES
      ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000101'),
      ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000103'),
      ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000101');
    GRANT SELECT ON public.profiles,public.allowed_lots TO authenticated;
    CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce((SELECT active AND consultation FROM public.profiles WHERE id=auth.uid()),false)
    $$;
    CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT coalesce((SELECT active AND global_access FROM public.profiles WHERE id=auth.uid()),false)
    $$;
    CREATE FUNCTION public.profile_can_access_cell(cell text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT cell='Embalagem' AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active)
        AND auth.uid()<>'00000000-0000-4000-8000-000000000004'
    $$;
    CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
      SELECT lot_id FROM public.allowed_lots WHERE actor=auth.uid()
        AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active)
    $$;
    CREATE FUNCTION public.can_access_production_lot(lot uuid) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
    BEGIN
      IF current_setting('test.forbid_row_lookup',true)='on' THEN
        RAISE EXCEPTION 'regression: repeated scalar lot authorization';
      END IF;
      RETURN lot IN (SELECT public.current_profile_readable_lot_ids());
    END; $$;
    CREATE TABLE public.production_lot_items(id int PRIMARY KEY,lot_id uuid,current_cell text,sector text);
    INSERT INTO public.production_lot_items VALUES
      (1,'00000000-0000-4000-8000-000000000101',NULL,'LSM'),
      (2,'00000000-0000-4000-8000-000000000101','Usinagem','LSM'),
      (3,'00000000-0000-4000-8000-000000000102','Usinagem','LSM'),
      (4,'00000000-0000-4000-8000-000000000103',NULL,'CS'),
      (5,'00000000-0000-4000-8000-000000000102','Embalagem','LSM');
    ALTER TABLE public.production_lot_items ENABLE ROW LEVEL SECURITY;
    GRANT SELECT,UPDATE ON public.production_lot_items TO authenticated;
    CREATE POLICY production_lot_items_scoped_read ON public.production_lot_items FOR SELECT TO authenticated USING (
      public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(current_cell)
      OR (nullif(btrim(current_cell),'') IS NULL AND public.can_access_production_lot(lot_id)));
    CREATE POLICY workspace_selected_read ON public.production_lot_items AS RESTRICTIVE FOR SELECT TO authenticated
      USING(sector=current_setting('test.sector',true));
    CREATE POLICY unchanged_write_guard ON public.production_lot_items FOR UPDATE TO authenticated
      USING(false) WITH CHECK(false);
  `);
  const scope = async (n, forbid = 'off') => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector','LSM',false),set_config('test.forbid_row_lookup',$2,false)",
      [n ? `00000000-0000-4000-8000-${String(n).padStart(12,'0')}` : '',forbid]);
    await db.exec('SET ROLE authenticated');
  };
  await scope(2);
  const legacyIds = await ids();
  assert.deepEqual(legacyIds,[1,5]);
  await db.exec('RESET ROLE');
  const guards = (await db.query("SELECT policyname,qual,with_check FROM pg_policies WHERE tablename='production_lot_items' AND policyname<>'production_lot_items_scoped_read' ORDER BY policyname")).rows;
  await db.exec(await readFile(migrationPath,'utf8'));
  await check('consultation resolves source items across its authorized lot without scalar lot checks',async()=>{
    await scope(1,'on'); assert.deepEqual(await ids(),[1,2,5]);
  });
  await check('unauthorized lot and other sector stay hidden',async()=>{
    await scope(1,'on'); const visible=await ids(); assert.ok(!visible.includes(3)); assert.ok(!visible.includes(4));
  });
  await check('accounts without consultation preserve original scope',async()=>{
    await scope(2); assert.deepEqual(await ids(),legacyIds);
  });
  await check('inactive account remains denied',async()=>{await scope(3);assert.deepEqual(await ids(),[]);});
  await check('unassigned account remains denied',async()=>{await scope(4);assert.deepEqual(await ids(),[]);});
  await check('admin retains selected-sector scope',async()=>{await scope(5,'on');assert.deepEqual(await ids(),[1,2,3,5]);});
  await check('missing identity remains denied',async()=>{await scope(null);assert.deepEqual(await ids(),[]);});
  await check('write permission is unchanged',async()=>{
    await scope(1,'on'); assert.deepEqual((await db.query("UPDATE public.production_lot_items SET current_cell='Embalagem' RETURNING id")).rows,[]);
  });
  await check('restrictive workspace and write policy definitions are unchanged',async()=>{
    await db.exec('RESET ROLE');
    assert.deepEqual((await db.query("SELECT policyname,qual,with_check FROM pg_policies WHERE tablename='production_lot_items' AND policyname<>'production_lot_items_scoped_read' ORDER BY policyname")).rows,guards);
  });
  await check('anonymous access remains denied',async()=>{
    await db.exec('SET ROLE anon'); await assert.rejects(db.query('SELECT * FROM public.production_lot_items'),/permission denied/);
  });
  console.log(`${checks} database checks passed`);
} finally { await db.close(); }
