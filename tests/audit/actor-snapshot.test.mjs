import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const migration = await readFile(new URL('../../supabase/migrations/20261028011249_system_audit_actor_snapshots.sql', import.meta.url), 'utf8');
const rollback = await readFile(new URL('../../supabase/rollbacks/20261028011249_system_audit_actor_snapshots.sql', import.meta.url), 'utf8');
const alice = '11111111-1111-4111-8111-111111111111';
const bob = '22222222-2222-4222-8222-222222222222';
const unknown = '33333333-3333-4333-8333-333333333333';

test('system audit actor snapshots and reversible historical repair', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    CREATE SCHEMA private;
    CREATE SCHEMA auth;
    CREATE ROLE anon;
    CREATE ROLE authenticated;
    CREATE ROLE service_role;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT '${bob}'::uuid $$;
    CREATE TABLE public.profiles (id uuid PRIMARY KEY, name text, email text, role text);
    INSERT INTO public.profiles VALUES
      ('${alice}', 'Alice', 'alice@example.test', 'admin'),
      ('${bob}', 'Bob', 'bob@example.test', 'supervisor');
    CREATE TABLE public.system_audit_logs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid,
      user_name text, user_email text, user_role text, action text,
      entity text, metadata jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );
    INSERT INTO public.system_audit_logs (user_id, action, entity, metadata) VALUES
      ('${alice}', 'admin_batch_completion.piece', 'production_pieces', '{"source":"worker"}'),
      ('${bob}', 'external_packaging.completed', 'promob_import_batches', '{"source":"rpc"}'),
      (null, 'scheduled_job', 'reports', '{}');
    INSERT INTO public.system_audit_logs (user_id,user_name,action) VALUES
      ('${alice}', 'Operador do coletor', 'operator_session_started'),
      ('${alice}', 'Alice', 'partial_snapshot'),
      ('${bob}', '   ', 'whitespace_snapshot');
  `);
  const before = (await db.query('SELECT * FROM public.system_audit_logs ORDER BY action')).rows;
  await db.exec(migration);

  await t.test('repairs exact stored IDs, preserving action, metadata, timestamps and anonymous/operator history', async () => {
    const after = (await db.query('SELECT * FROM public.system_audit_logs ORDER BY action')).rows;
    for (const row of after) {
      const original = before.find(r => r.id === row.id);
      const { user_name, user_email, user_role, ...rest } = row;
      const { user_name: oldName, user_email: oldEmail, user_role: oldRole, ...oldRest } = original;
      assert.deepEqual(rest, oldRest);
      if (!row.user_id || row.action === 'operator_session_started') {
        assert.deepEqual([user_name,user_email,user_role], [oldName,oldEmail,oldRole]);
      } else {
        assert.deepEqual([user_name,user_email,user_role], row.user_id === alice
          ? ['Alice','alice@example.test','admin'] : ['Bob','bob@example.test','supervisor']);
      }
    }
    assert.equal((await db.query('SELECT count(*)::int AS n FROM private.system_audit_actor_repairs_v1')).rows[0].n, 4);
  });

  async function insert(values) {
    const { rows } = await db.query(`INSERT INTO public.system_audit_logs
      (user_id,user_name,user_email,user_role,action) VALUES ($1,$2,$3,$4,'test') RETURNING *`, values);
    return rows[0];
  }

  await t.test('RPC/worker inserts resolve the initiating ID even when auth.uid() belongs to someone else', async () => {
    const a = await insert([alice,null,null,null]);
    const b = await insert([bob,null,null,null]);
    assert.deepEqual([a.user_name,a.user_email,a.user_role], ['Alice','alice@example.test','admin']);
    assert.deepEqual([b.user_name,b.user_email,b.user_role], ['Bob','bob@example.test','supervisor']);
  });

  await t.test('fills partial snapshots and whitespace without replacing nonempty fields', async () => {
    const a = await insert([alice,'Alice','historic@example.test',null]);
    assert.equal(a.user_email, 'historic@example.test');
    assert.equal(a.user_role, 'admin');
    const b = await insert([bob,'  ','  ','  ']);
    assert.deepEqual([b.user_name,b.user_email,b.user_role], ['Bob','bob@example.test','supervisor']);
  });

  await t.test('preserves operator identities and explicit complete snapshots', async () => {
    const a = await insert([alice,'Operador do coletor',null,null]);
    assert.deepEqual([a.user_name,a.user_email,a.user_role], ['Operador do coletor',null,null]);
    const b = await insert([alice,'Original name','original@example.test','operator']);
    assert.deepEqual([b.user_name,b.user_email,b.user_role], ['Original name','original@example.test','operator']);
  });

  await t.test('does not invent an actor for system events or accounts with no profile', async () => {
    const a = await insert([null,null,null,null]);
    const b = await insert([unknown,null,null,null]);
    assert.equal(a.user_name, null);
    assert.equal(b.user_name, null);
    assert.equal(b.user_id, unknown);
  });

  await t.test('uses email when the exact profile has no name', async () => {
    await db.exec(`INSERT INTO public.profiles VALUES ('${unknown}', ' ', 'fallback@example.test', 'viewer')`);
    assert.equal((await insert([unknown,null,null,null])).user_name, 'fallback@example.test');
  });

  await t.test('does not expose the privileged helper or repair ledger to application roles', async () => {
    for (const role of ['anon','authenticated','service_role']) {
      const row = (await db.query(`SELECT
        has_function_privilege($1,'private.fill_system_audit_actor_snapshot_v1()','EXECUTE') AS executable,
        has_table_privilege($1,'private.system_audit_actor_repairs_v1','SELECT') AS readable`, [role])).rows[0];
      assert.equal(row.executable, false);
      assert.equal(row.readable, false);
    }
    assert.equal((await db.query(`SELECT relrowsecurity FROM pg_class
      WHERE oid='private.system_audit_actor_repairs_v1'::regclass`)).rows[0].relrowsecurity, true);
  });

  await t.test('new profile edits do not rewrite old event snapshots', async () => {
    const a = await insert([alice,null,null,null]);
    await db.exec(`UPDATE public.profiles SET name='Renamed Alice' WHERE id='${alice}'`);
    await db.query(`UPDATE public.system_audit_logs SET metadata='{"checked":true}' WHERE id=$1`, [a.id]);
    assert.equal((await db.query('SELECT user_name FROM public.system_audit_logs WHERE id=$1',[a.id])).rows[0].user_name,'Alice');
    assert.equal((await insert([alice,null,null,null])).user_name,'Renamed Alice');
  });

  await t.test('migration can be reapplied without changing recovered identities', async () => {
    const original = (await db.query('SELECT * FROM private.system_audit_actor_repairs_v1 ORDER BY log_id')).rows;
    await db.exec(migration);
    const rows = (await db.query('SELECT * FROM private.system_audit_actor_repairs_v1 ORDER BY log_id')).rows;
    for (const row of original) assert.deepEqual(rows.find(r => r.log_id === row.log_id), row);
  });

  await t.test('rollback restores historical fields and preserves later corrections', async () => {
    const changed = before.find(r => r.action === 'partial_snapshot');
    await db.query(`UPDATE public.system_audit_logs SET user_name='Later correction' WHERE id=$1`, [changed.id]);
    await db.exec(rollback);
    for (const row of before) {
      const actual = (await db.query('SELECT * FROM public.system_audit_logs WHERE id=$1', [row.id])).rows[0];
      if (row.id === changed.id) assert.equal(actual.user_name, 'Later correction');
      else assert.deepEqual(actual, row);
    }
    assert.equal((await insert([bob,null,null,null])).user_name, null);
  });
});
