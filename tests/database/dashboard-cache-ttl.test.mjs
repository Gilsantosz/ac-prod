// Teto do cache das baixas confirmadas do Painel (20261115020000).
// Carrega a definição real de produção de private.dashboard_external_completion_cached_v1,
// com dependências mínimas, e prova: cache de 1 hora sem mudança volta do cache;
// token novo (dados mudaram) recalcula; migração idempotente; rollback exato.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const name = '20261115020000_dashboard_cache_revision_ttl_v1.sql';
const migration = await read('../../supabase/migrations/' + name);
const rollback = await read('../../supabase/rollbacks/' + name);
const db = new PGlite();
let checks = 0;
const eq = (a, b, note) => { assert.deepEqual(a, b, note); checks++; };
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

await db.exec(`
CREATE SCHEMA private; CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '10000000-0000-4000-8000-000000000001'::uuid$$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, active boolean, role text, permissions jsonb);
INSERT INTO public.profiles VALUES('10000000-0000-4000-8000-000000000001',true,'admin','{}');
CREATE TABLE private.external_packaging_imports(id uuid, batch_id uuid, sector_id uuid, source_kind text, state text, completed_at timestamptz, confirmed_at timestamptz);
CREATE TABLE private.external_packaging_decisions(import_id uuid, processed boolean, action text, result text, processed_at timestamptz);
CREATE TABLE private.dashboard_external_completion_cache_v1(cache_key text PRIMARY KEY, token text NOT NULL, payload jsonb NOT NULL, computed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE private.function_definition_backups_v1(name text NOT NULL, migration text NOT NULL, definition text NOT NULL, saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(name, migration));
CREATE TABLE private.test_state(revision text, computations integer);
INSERT INTO private.test_state VALUES('r1',0);
CREATE FUNCTION private.dashboard_external_completion_selected_v1() RETURNS uuid LANGUAGE sql AS $$SELECT '20000000-0000-4000-8000-000000000002'::uuid$$;
CREATE FUNCTION private.consultation_paging_enabled_v2() RETURNS boolean LANGUAGE sql AS $$SELECT true$$;
CREATE FUNCTION private.dashboard_external_completion_revision_v1(uuid[]) RETURNS text LANGUAGE sql AS $$SELECT revision FROM private.test_state$$;
CREATE FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
BEGIN UPDATE private.test_state SET computations=computations+1; RETURN jsonb_build_object('revision',(SELECT revision FROM private.test_state)); END $$;
CREATE FUNCTION private.dashboard_external_completion_manifest_v2(date,date) RETURNS jsonb LANGUAGE sql AS $$SELECT '{"batches":[]}'::jsonb$$;
`);
await db.exec(await read('./fixtures/dashboard_external_completion_cached_v1.sql'));

const fn = "'private.dashboard_external_completion_cached_v1(text,date,date,uuid)'::regprocedure";
const def = () => value(`SELECT pg_get_functiondef(${fn})`);
const computations = () => value('SELECT computations FROM private.test_state');
const batch = () => value("SELECT private.dashboard_external_completion_cached_v1('batch','2026-11-01','2026-11-13','30000000-0000-4000-8000-000000000003')");
const age = interval => db.exec(`UPDATE private.dashboard_external_completion_cache_v1 SET computed_at=clock_timestamp()-interval '${interval}'`);
const original = await def();

// Antes: um cache de 1 hora com os mesmos dados é descartado e recalculado.
eq(await batch(), { revision: 'r1' }, 'primeiro cálculo');
eq(await computations(), 1, 'primeiro cálculo grava o cache');
await age('1 hour');
await batch();
eq(await computations(), 2, 'antes da correção: cache de 1 hora sem mudança é recalculado');

await db.exec(migration);
const patched = await def();
await db.exec(migration);
eq(await def(), patched, 'migração idempotente');
eq(patched.replace("interval '12 hours'", "interval '15 minutes'"), original, 'só o teto muda');
eq(await value("SELECT count(*)::int FROM private.function_definition_backups_v1 WHERE migration='20261115020000' AND definition=$1", [original]), 1, 'definição anterior salva');

// Depois: mesmo token, 1 hora depois -> responde do cache sem recalcular.
await age('1 hour');
eq(await batch(), { revision: 'r1' }, 'responde do cache');
eq(await computations(), 2, 'cache de 1 hora com os mesmos dados não recalcula');
// Dados mudaram (nova revisão do lote) -> recalcula na hora, mesmo com cache recente.
await db.exec("UPDATE private.test_state SET revision='r2'");
eq(await batch(), { revision: 'r2' }, 'revisão nova devolve o dado novo');
eq(await computations(), 3, 'revisão nova recalcula');
// Teto de 12 horas continua valendo.
await age('13 hours');
await batch();
eq(await computations(), 4, 'acima de 12 horas recalcula');

await db.exec(rollback); await db.exec(rollback);
eq(await def(), original, 'rollback restaura a definição exata');
await db.exec(migration);
eq(await def(), patched, 'reaplicação após rollback');

console.log(JSON.stringify({ checks, migration: name }));
await db.close();
