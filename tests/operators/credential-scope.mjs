import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Run the actual current personnel RPC over the existing isolated operator
// fixture. The baseline definitions contain no employees or credentials.
globalThis.__OPERATOR_AFTER_DATABASE_TESTS = async (db, { uid, sector, otherSector, actor, cell, input }) => {
  const read = path => readFile(new URL(path, import.meta.url), 'utf8');
  const scalar = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
  let checks = 0, serial = 800;
  const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
  const denied = async (action, pattern) => { await assert.rejects(action, pattern); checks++; };
  const scope = async (who = actor, target = sector, manage = true) => {
    await db.exec('RESET ROLE');
    await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('fixture.sector',$2,false),set_config('fixture.manager',$3,false)", [who, target, String(manage)]);
    await db.exec('SET ROLE authenticated');
  };
  await db.exec(`RESET ROLE; CREATE SCHEMA private;
    CREATE TABLE public.sectors(id uuid PRIMARY KEY,name text,active boolean);
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb,access_scope jsonb);
    CREATE TABLE public.sector_operators(sector_id uuid,operator_id uuid);
    CREATE TABLE public.hr_employers(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),sector_id uuid,name text,establishment_name text,created_by uuid);
    CREATE TABLE public.hr_employees(id uuid PRIMARY KEY,sector_id uuid,name text,corporate_id text,employer_id uuid,operator_id uuid,active boolean,source text,source_key text,source_details jsonb DEFAULT '{}',created_by uuid,revision integer DEFAULT 1,updated_at timestamptz);
    CREATE TABLE public.hr_employee_sectors(employee_id uuid,sector_id uuid,PRIMARY KEY(employee_id,sector_id));
    CREATE TABLE public.hr_allocations(id uuid,employee_id uuid,sector_id uuid,cell_id uuid,cell_name text,shift text,valid_from date,valid_until date);
    CREATE TABLE public.hr_workspace_settings(sector_id uuid PRIMARY KEY,revision integer,updated_at timestamptz,updated_by uuid);
    CREATE TABLE private.hr_employee_supervisors(employee_id uuid,sector_id uuid,supervisor_id uuid);
    CREATE TABLE private.hr_command_receipts(actor_id uuid,request_id uuid,sector_id uuid,payload_hash text,result jsonb,created_at timestamptz,PRIMARY KEY(actor_id,request_id));
    CREATE TABLE private.hr_outbox(sector_id uuid,workspace_revision integer,entity text,entity_id uuid,record_revision integer);
    CREATE TABLE private.hr_record_revisions(sector_id uuid,entity text,entity_id uuid,revision integer,actor_id uuid,operation text,previous_data jsonb,current_data jsonb);
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT current_setting('fixture.sector')::uuid$$;
    CREATE FUNCTION private.sector_can_read(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT $1=current_setting('fixture.sector')::uuid$$;
    CREATE FUNCTION private.hr_cell_visible(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM public.cells WHERE id=$2 AND sector_id=$1)$$;
    GRANT USAGE ON SCHEMA private TO authenticated;
  `);
  const supervisor = uid(701), employee = uid(702), employer = uid(703), foreignEmployee = uid(704);
  await db.query("INSERT INTO public.sectors VALUES($1,'Synthetic plant',true),($2,'Other plant',true)", [sector, otherSector]);
  const team = { people_teams: { [sector]: { mode: 'shifts', shifts: ['3º Turno'], cell_ids: [], employee_ids: [] } } };
  for (const [id, role] of [[actor, 'admin'], [supervisor, 'supervisor']]) {
    await db.query("INSERT INTO public.profiles VALUES($1,$2,true,'{\"manage_hr_records\":true}', $3)", [id, role, JSON.stringify(team)]);
  }
  await db.query("INSERT INTO public.hr_employers(id,sector_id,name) VALUES($1,$2,'Synthetic employer')", [employer, sector]);
  await scope();
  const operator = (await scalar('SELECT public.admin_upsert_operator_v2(NULL,$1)', [JSON.stringify({ ...input, login_name: 'synthetic.scope', registration: 'OLD-SYNTHETIC' })])).operator;
  await db.exec('RESET ROLE');
  await db.query('INSERT INTO public.sector_operators VALUES($1,$2)', [sector, operator.id]);
  for (const [id, target, op, number] of [[employee, sector, operator.id, '000123'], [foreignEmployee, otherSector, null, '000456']]) {
    await db.query("INSERT INTO public.hr_employees(id,sector_id,name,corporate_id,employer_id,operator_id,active) VALUES($1,$2,'Synthetic employee',$3,$4,$5,true)", [id, target, number, employer, op]);
    await db.query('INSERT INTO public.hr_employee_sectors VALUES($1,$2)', [id, target]);
  }
  const definitions = JSON.parse(await read('./access-scope-before.json'));
  for (const name of ['hr_employee_in_sector', 'hr_can_manage_supervisors', 'hr_permissions', 'hr_supervisor_can_view', 'hr_supervised_employee_in_sector', 'hr_link_operator', 'hr_operator_candidates']) {
    await db.exec(definitions.find(row => row.proname === name).definition);
  }
  await db.exec(`CREATE FUNCTION public.fixture_candidates() RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT private.hr_operator_candidates()$$;
    CREATE FUNCTION public.fixture_save(uuid,jsonb,uuid,integer,uuid) RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT private.hr_link_operator($1,$2,$3,$4,$5)$$;`);
  const body = { ...input, login_name: 'synthetic.scope', registration: '000123', corporate_id: '000123', employer_id: employer };
  const save = (op = operator.id, person = employee, revision = 1, request = uid(++serial), changes = {}) => scalar('SELECT public.fixture_save($1,$2,$3,$4,$5)', [op, JSON.stringify({ ...body, ...changes }), person, revision, request]);
  await scope();
  eq((await scalar('SELECT public.fixture_candidates()')).candidates.length, 0, 'reproduce hidden employee with a personal team filter');
  await denied(() => save(), /HR_RESOURCE_OUTSIDE_SECTOR/);
  await denied(() => save(operator.id, null, null), /HR_RESOURCE_OUTSIDE_SECTOR/);
  await denied(() => save(null, null, null), /HR_RESOURCE_OUTSIDE_SECTOR/);
  await db.exec('RESET ROLE');
  const teamFilterBefore = await scalar("SELECT pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure)");
  const migration = await read('../../supabase/migrations/20261110143624_operator_credential_scope.sql');
  await db.exec(migration);
  eq(await scalar("SELECT pg_get_functiondef('private.hr_supervisor_can_view(uuid,uuid)'::regprocedure)"), teamFilterBefore, 'People team filtering is preserved');
  eq(await scalar("SELECT has_function_privilege('anon','private.hr_operator_employee_access_v1(uuid,uuid)','EXECUTE')"), false);
  await scope();
  eq((await scalar('SELECT public.fixture_candidates()')).candidates.map(row => row.id), [employee], 'administrator can manage the same-sector operator');
  const request = uid(++serial), saved = await save(operator.id, employee, 1, request);
  eq(saved.success, true); eq(saved.operator.corporate_id, '000123');
  for (const secret of ['registration', 'registration_normalized', 'credential_hash']) eq(secret in saved.operator, false);
  eq(await save(operator.id, employee, 1, request), saved, 'idempotent credential save');
  await denied(() => save(operator.id, employee, 1), /HR_STALE_REVISION/);
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT registration FROM public.operators WHERE id=$1', [operator.id]), '000123', 'leading zeros survive credential reset');
  eq(await scalar('SELECT login_enabled FROM public.operators WHERE id=$1', [operator.id]), true);
  eq(await scalar('SELECT count(*)::int FROM private.hr_record_revisions'), 1, 'audit exactly once');
  await scope();
  eq((await save(operator.id, null, null, uid(++serial), { registration: null })).success, true, 'legacy implicit person link can edit without resetting the password');
  await db.exec('RESET ROLE');
  eq(await scalar('SELECT registration FROM public.operators WHERE id=$1', [operator.id]), '000123');
  await scope(); await denied(() => save(operator.id, foreignEmployee), /HR_RESOURCE_OUTSIDE_SECTOR/);
  await scope(actor, otherSector); await denied(() => save(), /HR_OPERATOR_OUTSIDE_SECTOR/);
  await scope(actor, sector, false); await denied(() => save(), /HR_COMMAND_DENIED/);
  await scope(supervisor); eq((await scalar('SELECT public.fixture_candidates()')).candidates, []);
  await denied(() => save(), /HR_PERSON_OUTSIDE_SUPERVISOR_SCOPE/);
  await db.exec('RESET ROLE');
  await db.query("UPDATE public.profiles SET access_scope='{}',active=false WHERE id=$1", [actor]);
  await scope(); await denied(() => save(), /HR_ACCESS_DENIED/);
  await db.exec('RESET ROLE');
  await denied(() => db.exec(migration), /OPERATOR_CREDENTIAL_SCOPE_DRIFT/);
  console.log('OPERATOR_CREDENTIAL_SCOPE_OK', checks, 'checks; reproduced production failure, leading zeros, replay, permissions and sector isolation');
};
await import('./database.mjs');
