import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
const migration = await readFile(new URL('../../supabase/migrations/20261122210000_client_activity_audit_v1.sql', import.meta.url), 'utf8');
const workspace = await readFile(new URL('../../supabase/migrations/20261001171651_sector_workspace_isolation_v1.sql', import.meta.url), 'utf8');
const selectedFunction = workspace.match(/CREATE FUNCTION private.ws_requested_sector\(\)[\s\S]*?\$fn\$;/)[0];
const alice = '11111111-1111-4111-8111-111111111111', bob = '22222222-2222-4222-8222-222222222222';
const sector = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', other = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const event = { id: '33333333-3333-4333-8333-333333333333', tab_id: '44444444-4444-4444-8444-444444444444', action: 'page_access', page: '/logs-sistema', user_id: bob, user_name: 'Forged', session_id: 'session-a' };
test('client audit migration executes locally with scoped identity, replay and session checks', async t => {
  const db = new PGlite(); t.after(() => db.close());
  await db.exec(`CREATE SCHEMA private; CREATE SCHEMA auth; CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claims',true)::jsonb $$;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT (auth.jwt()->>'sub')::uuid $$;
    CREATE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT auth.jwt()->>'role' $$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,email text,role text,active boolean);
    CREATE TABLE public.sectors(id uuid PRIMARY KEY,active boolean);
    CREATE FUNCTION private.sector_can_read(p_sector uuid) RETURNS boolean LANGUAGE sql AS $$ SELECT p_sector='${sector}'::uuid $$;
    CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql AS $$ SELECT role FROM public.profiles WHERE id=auth.uid() $$;
    CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql AS $$ SELECT false $$;
    CREATE TABLE private.ws_ownership(relation_name text,resource_id text,sector_id uuid,source text,PRIMARY KEY(relation_name,resource_id));
    CREATE TABLE public.system_audit_logs(id uuid PRIMARY KEY,user_id uuid,user_name text,user_email text,user_role text,action text,entity text,entity_id text,entity_label text,page text,route text,method text,old_value jsonb,new_value jsonb,metadata jsonb,user_agent text,session_id text,success boolean,error_message text,created_at timestamptz);
    INSERT INTO public.profiles VALUES('${alice}','Alice','alice@example.test','admin',true),('${bob}','Bob','bob@example.test','operator',true);
    INSERT INTO public.sectors VALUES('${sector}',true),('${other}',true);`);
  await db.exec(selectedFunction); await db.exec(migration);
  async function context(user = alice, selected = sector, session = 'session-a') {
    await db.query("SELECT set_config('request.jwt.claims',$1,false),set_config('request.headers',$2,false)", [JSON.stringify({ sub: user, role: 'authenticated', session_id: session }), JSON.stringify({ 'x-client-info': `acprod-workspace/1/${selected}` })]);
  }
  const record = async input => (await db.query('SELECT public.record_client_activity_v1($1::jsonb) result',[JSON.stringify(input)])).rows[0].result;
  await context();
  await t.test('uses the authenticated actor, acknowledges identical retries once and retains page/time', async () => {
    assert.equal((await record(event)).confirmed,true); assert.equal((await record(event)).confirmed,true);
    const rows = (await db.query('SELECT * FROM public.system_audit_logs')).rows;
    assert.equal(rows.length,1); assert.equal(rows[0].user_id,alice); assert.equal(rows[0].user_name,'Alice'); assert.equal(rows[0].page,'/logs-sistema');
  });
  await t.test('rejects cross-account replay, unauthorized sector and missing authentication', async () => {
    await context(bob); await assert.rejects(record(event), /Conflito/);
    await context(alice,other); await assert.rejects(record({ ...event, id: '55555555-5555-4555-8555-555555555555' }), /DENIED/);
    await context(null); await assert.rejects(record(event), /DENIED|obrigatórios/); await context();
  });
  await t.test('shows recent sessions only to authorized readers and closes logout without resurrection', async () => {
    const presence = { ...event, action: 'presence', page: '/consulta-mobile' }; await record(presence);
    assert.equal((await db.query('SELECT public.list_recent_browser_activity_v1() sessions')).rows[0].sessions.length,1);
    await context(bob); await assert.rejects(db.query('SELECT public.list_recent_browser_activity_v1()'), /Acesso negado/); await context();
    await record({ ...event, id: '66666666-6666-4666-8666-666666666666', action: 'logout' });
    await record(presence);
    assert.deepEqual((await db.query('SELECT public.list_recent_browser_activity_v1() sessions')).rows[0].sessions,[]);
  });
  await t.test('replayed logout from an earlier session cannot end the current session', async () => {
    await context(alice,sector,'new-session'); await record({ ...event, action: 'presence', session_id: 'new-session' });
    await record({ ...event, id: '77777777-7777-4777-8777-777777777777', action: 'logout' });
    assert.equal((await db.query('SELECT public.list_recent_browser_activity_v1() sessions')).rows[0].sessions.length,1);
  });
  await t.test('denies anonymous execution and direct application reads of the presence table', async () => {
    assert.equal((await db.query("SELECT has_function_privilege('anon','public.record_client_activity_v1(jsonb)','EXECUTE') allowed")).rows[0].allowed,false);
    assert.equal((await db.query("SELECT has_table_privilege('authenticated','private.browser_activity_sessions_v1','SELECT') allowed")).rows[0].allowed,false);
  });
  await t.test('ephemeral presence does not prevent removing an account or alter audit history', async () => {
    await context(bob); await record({ ...event, action: 'presence', session_id: 'session-a' });
    const count = (await db.query('SELECT count(*) n FROM public.system_audit_logs')).rows[0].n;
    await db.query('DELETE FROM public.profiles WHERE id=$1',[bob]);
    assert.equal((await db.query('SELECT count(*) n FROM private.browser_activity_sessions_v1 WHERE user_id=$1',[bob])).rows[0].n,0);
    assert.equal((await db.query('SELECT count(*) n FROM public.system_audit_logs')).rows[0].n,count);
    await context();
  });
});
