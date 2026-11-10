import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// No application connection or real operator data is used. The base/v2 RPC
// definitions are the exact scoped production definitions captured on 2026-10-12.
const db = new PGlite();
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sector = uid(1), otherSector = uid(2), actor = uid(3);
const cell = uid(10), otherCell = uid(11);
const machine = uid(20), secondMachine = uid(21), foreignMachine = uid(22);
const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
let checks = 0;
const equal = (a, b) => { assert.deepEqual(a, b); checks++; };
const baseline = await readFile(new URL('./current-rpcs.sql', import.meta.url), 'utf8');
const migration = await readFile(new URL('../../supabase/migrations/20261012181231_operator_machine_primary_null_safe.sql', import.meta.url), 'utf8');
const scope = async (s = sector, manager = true) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('fixture.sector',$2,false),set_config('fixture.manager',$3,false)", [actor,s,String(manager)]);
  await db.exec('SET ROLE authenticated');
};
const input = {
  name:'Synthetic packaging operator', login_name:'synthetic.packaging',
  registration:'SYNTHETIC_PIN', shift:'2º Turno',
  shift_start_time:'14:00:00', shift_end_time:'22:00:00',
  primary_cell_id:cell, primary_machine_id:null, cell_ids:[cell],
  machine_ids:[machine], replacement_enabled:true, active:true,
};
const save = (id = null, changes = {}) => scalar('SELECT public.admin_upsert_operator_v2($1,$2)', [id, JSON.stringify({...input,...changes})]);
const assignments = id => scalar("SELECT coalesce(jsonb_agg(jsonb_build_object('machine',machine_id,'primary',is_primary) ORDER BY machine_id),'[]') FROM public.operator_machine_assignments WHERE operator_id=$1 AND active", [id]);
const definition = () => scalar("SELECT pg_get_functiondef('public.admin_upsert_operator(uuid,jsonb)'::regprocedure)");
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA auth; CREATE SCHEMA extensions; CREATE SCHEMA sector_workspace;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE TABLE public.cells(id uuid PRIMARY KEY, name text, active boolean DEFAULT true, sector_id uuid);
    CREATE TABLE public.production_machines(id uuid PRIMARY KEY, name text, cell_name text, active boolean DEFAULT true, sector_id uuid);
    CREATE TABLE public.operators(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,role text,active boolean,
      registration text,registration_normalized text,credential_hash text,
      login_name text UNIQUE,primary_cell text,cells text[],shift text,
      shift_start_time time,shift_end_time time,timezone text,replacement_enabled boolean,
      login_enabled boolean,primary_cell_id uuid,primary_machine_id uuid,
      deactivated_at timestamptz,deactivated_by uuid,
      sector_id uuid DEFAULT current_setting('fixture.sector')::uuid);
    CREATE TABLE public.operator_cell_assignments(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operator_id uuid REFERENCES public.operators,
      cell_id uuid REFERENCES public.cells,is_primary boolean NOT NULL DEFAULT false,
      active boolean NOT NULL DEFAULT true,valid_from timestamptz,valid_until timestamptz,
      assigned_by uuid,updated_at timestamptz DEFAULT now());
    CREATE TABLE public.operator_machine_assignments(
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),operator_id uuid REFERENCES public.operators,
      machine_id uuid REFERENCES public.production_machines,is_primary boolean NOT NULL DEFAULT false,
      active boolean NOT NULL DEFAULT true,valid_from timestamptz,valid_until timestamptz,
      assigned_by uuid,updated_at timestamptz DEFAULT now());
    CREATE VIEW sector_workspace.cells AS SELECT * FROM public.cells WHERE sector_id=current_setting('fixture.sector')::uuid;
    CREATE VIEW sector_workspace.production_machines AS SELECT * FROM public.production_machines WHERE sector_id=current_setting('fixture.sector')::uuid;
    CREATE VIEW sector_workspace.operators AS SELECT * FROM public.operators WHERE sector_id=current_setting('fixture.sector')::uuid;
    -- Synthetic permission dependencies; production guards themselves are unchanged.
    CREATE FUNCTION public.can_manage_operators() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('fixture.manager',true),'false')::boolean$$;
    CREATE FUNCTION public.can_manage_operator_scope(op uuid,ids uuid[]) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT public.can_manage_operators()
       AND (op IS NULL OR EXISTS(SELECT 1 FROM sector_workspace.operators WHERE id=op))
       AND NOT EXISTS(SELECT 1 FROM unnest(ids) requested(cell_id) WHERE NOT EXISTS(SELECT 1 FROM sector_workspace.cells c WHERE c.id=requested.cell_id))
    $$;
    GRANT USAGE ON SCHEMA public,auth,sector_workspace TO authenticated;
  `);
  await db.query("INSERT INTO public.cells VALUES($1,'Embalagem',true,$2),($3,'Foreign cell',true,$4)", [cell,sector,otherCell,otherSector]);
  await db.query("INSERT INTO public.production_machines VALUES($1,'Projepack','Embalagem',true,$4),($2,'Second packer','Embalagem',true,$4),($3,'Foreign machine','Foreign cell',true,$5)", [machine,secondMachine,foreignMachine,sector,otherSector]);
  await db.exec(baseline);
  await db.exec(`REVOKE ALL ON FUNCTION public.admin_upsert_operator(uuid,jsonb),public.admin_upsert_operator_v2(uuid,jsonb) FROM PUBLIC,anon;
    GRANT EXECUTE ON FUNCTION public.admin_upsert_operator(uuid,jsonb),public.admin_upsert_operator_v2(uuid,jsonb) TO authenticated,service_role;`);
  const before = await definition();
  const wrapperBefore = await scalar("SELECT pg_get_functiondef('public.admin_upsert_operator_v2(uuid,jsonb)'::regprocedure)");
  const metadata = () => scalar("SELECT jsonb_build_object('acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef,'oid',oid::text) FROM pg_proc WHERE oid='public.admin_upsert_operator(uuid,jsonb)'::regprocedure");
  const metaBefore = await metadata();
  equal(await scalar("SELECT md5(pg_get_functiondef('public.admin_upsert_operator(uuid,jsonb)'::regprocedure))"),'6eec9e99abb4fe83f3d4dbe0ebc4484b');
  await scope();
  // Reproduce the screenshot against the unmodified real RPC, including rollback.
  await assert.rejects(() => save(), /is_primary.*not-null constraint/); checks++;
  await db.exec('RESET ROLE');
  equal(await scalar('SELECT count(*)::int FROM public.operators'),0);
  equal(await scalar('SELECT count(*)::int FROM public.operator_cell_assignments'),0);
  await db.exec(migration);
  equal(await definition(),before.replace('requested.machine_id = v_primary_machine_id','coalesce(requested.machine_id = v_primary_machine_id, false)'));
  equal(await metadata(),metaBefore);
  equal(await scalar("SELECT pg_get_functiondef('public.admin_upsert_operator_v2(uuid,jsonb)'::regprocedure)"),wrapperBefore);
  equal(await scalar("SELECT attnotnull FROM pg_attribute WHERE attrelid='public.operator_machine_assignments'::regclass AND attname='is_primary'"),true);
  equal(await scalar("SELECT has_function_privilege('anon','public.admin_upsert_operator_v2(uuid,jsonb)','EXECUTE')"),false);
  await scope();
  const created = await save(); equal(created.success,true);
  const id = created.operator.id;
  equal(created.operator.primary_machine_id,null);
  equal(created.operator.shift_start_time,'14:00:00'); equal(created.operator.shift_end_time,'22:00:00');
  equal(created.operator.replacement_enabled,true);
  for (const field of ['registration','registration_normalized','credential_hash']) equal(field in created.operator,false);
  await db.exec('RESET ROLE');
  equal(await assignments(id),[{machine,primary:false}]);
  await scope();
  equal((await save(id,{registration:'',machine_ids:[machine,secondMachine],primary_machine_id:machine})).success,true);
  await db.exec('RESET ROLE');
  equal(await assignments(id),[{machine,primary:true},{machine:secondMachine,primary:false}]);
  const edit = {registration:'',machine_ids:[machine,secondMachine],primary_machine_id:null};
  await scope(); equal((await save(id,edit)).success,true);
  await db.exec('RESET ROLE');
  equal(await assignments(id),[{machine,primary:false},{machine:secondMachine,primary:false}]);
  equal(await scalar('SELECT registration FROM public.operators WHERE id=$1',[id]),'SYNTHETIC_PIN');
  equal(await scalar('SELECT count(*)::int FROM public.operator_machine_assignments WHERE operator_id=$1 AND NOT active AND valid_until IS NOT NULL',[id]),3);
  equal(await scalar('SELECT count(*)::int FROM public.operator_machine_assignments WHERE is_primary IS NULL'),0);
  const countBefore = await scalar('SELECT count(*)::int FROM public.operator_machine_assignments');
  await scope(); equal((await save(id,{...edit,primary_machine_id:foreignMachine})).success,false);
  equal((await save(id,{...edit,machine_ids:[foreignMachine]})).success,false);
  await db.exec('RESET ROLE'); equal(await scalar('SELECT count(*)::int FROM public.operator_machine_assignments'),countBefore);
  await scope(otherSector); equal((await save(id,edit)).success,false);
  await scope(sector,false); equal((await save(id,edit)).success,false);
  await scope();
  equal((await save(id,{registration:'',machine_ids:[],primary_machine_id:null})).success,true);
  await db.exec('RESET ROLE'); equal(await assignments(id),[]);
  // Unrelated failures also keep operator fields/history atomic.
  await scope();
  equal((await save(null,{login_name:input.login_name,registration:'OTHER_SYNTHETIC_PIN'})).success,false);
  await db.exec('RESET ROLE'); equal(await scalar('SELECT count(*)::int FROM public.operators'),1);
  // The patch refuses unexpected function lineage rather than overwriting it.
  await assert.rejects(() => db.exec(migration), /OPERATOR_PRIMARY_MACHINE_RPC_DRIFT/); checks++;
  const rollback = await readFile(new URL('../../supabase/rollbacks/20261012181231_operator_machine_primary_null_safe.sql', import.meta.url), 'utf8');
  await db.exec(rollback);
  equal(await definition(),before);
  equal(await metadata(),metaBefore);
  equal(await scalar('SELECT count(*)::int FROM public.operators'),1);
  await db.exec(migration);
  await scope();
  equal((await save(id,edit)).success,true);
  await globalThis.__OPERATOR_AFTER_DATABASE_TESTS?.(db, { uid, sector, otherSector, actor, cell, machine, input });
  console.log(`OPERATOR_MACHINE_PRIMARY_OK ${checks} checks: reproduced failure, create/edit, optional primary, PIN preservation, scope and history`);
} catch (error) {
  console.error('OPERATOR_MACHINE_PRIMARY_FAILED', error.message);
  process.exitCode = 1;
} finally { await db.close(); }
