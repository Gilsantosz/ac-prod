import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Prova da migração 20261118165331: o cálculo original de lotes visíveis fica
// intacto numa função interna e a função pública só reaproveita o resultado
// dentro da mesma transação, para o mesmo usuário e setor, enquanto a transação
// não gravou nada.
const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const md5 = text => createHash('md5').update(text).digest('hex');
const migration = await read('supabase/migrations/20261118165331_readable_lots_transaction_cache_v1.sql');
const previous = await read('supabase/migrations/20261110222512_consultation_shared_scope_read_v3.sql');
const body = (sql, header) => {
  const start = sql.indexOf(header);
  assert.notEqual(start, -1, `${header} ausente`);
  const from = sql.indexOf('AS $function$', start) + 'AS $function$'.length;
  return sql.slice(from, sql.indexOf('$function$', from));
};

// 1. O corpo interno é exatamente o corpo vigente em produção (md5 do prosrc).
const originalBody = body(previous, 'CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()');
const innerBody = body(migration, 'CREATE FUNCTION private.current_profile_readable_lot_ids_uncached_v1()');
assert.equal(md5(originalBody), '25f405b92db3202ba507f5623bc53255', 'baseline do repositório difere da produção');
assert.equal(innerBody, originalBody, 'a função interna deve manter o cálculo original sem alteração');

// 2. Travas de implantação: baseline conferida, função interna fechada e contrato atualizado.
assert.match(migration, /md5\(d\)<>'73f7e7bb6016d47b0d343ce9291c1be5'/);
assert.match(migration, /REVOKE ALL ON FUNCTION private\.current_profile_readable_lot_ids_uncached_v1\(\) FROM PUBLIC, anon, authenticated, service_role;/);
assert.match(migration, /UPDATE private\.file_job_function_journal_v1 SET after_hash=md5\(d\)/);
assert.match(migration, /UPDATE private\.collection_piece_status_scope_contract_v1 SET contract=jsonb_set\(contract,'\{functions\}',entries\)/);

// 3. Comportamento do cache com dependências simuladas.
const wrapperStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.current_profile_readable_lot_ids()');
const wrapper = migration.slice(wrapperStart, migration.indexOf('$function$\n;', migration.indexOf('AS $function$', wrapperStart)) + '$function$\n;'.length);
const db = new PGlite();
await db.exec(`CREATE SCHEMA private;
CREATE TABLE private.writes(id int);
CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
CREATE FUNCTION private.current_profile_readable_lot_ids_uncached_v1() RETURNS SETOF uuid LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM set_config('test.calls', (coalesce(nullif(current_setting('test.calls',true),''),'0')::int + 1)::text, true);
  RETURN QUERY SELECT unnest(string_to_array(nullif(current_setting('test.lots',true),''), ',')::uuid[]);
END $$;
-- Simula uma função de consulta com SET próprio que consulta os lotes.
CREATE FUNCTION private.consulta_com_set() RETURNS int LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $$
BEGIN RETURN (SELECT count(*) FROM public.current_profile_readable_lot_ids()); END $$;`);
await db.exec(wrapper);

const A = '10000000-0000-4000-8000-00000000000a', B = '10000000-0000-4000-8000-00000000000b';
const S1 = '20000000-0000-4000-8000-000000000001', S2 = '20000000-0000-4000-8000-000000000002';
const L1 = '30000000-0000-4000-8000-000000000001', L2 = '30000000-0000-4000-8000-000000000002', L3 = '30000000-0000-4000-8000-000000000003';
const set = (key, value) => db.query('SELECT set_config($1,$2,true)', [key, value]);
const lots = async () => (await db.query('SELECT x::text id FROM public.current_profile_readable_lot_ids() x ORDER BY 1')).rows.map(row => row.id);
const calls = async () => Number((await db.query("SELECT coalesce(nullif(current_setting('test.calls',true),''),'0') n")).rows[0].n);
let checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };

async function transaction(run) {
  await db.exec('BEGIN');
  try { await run(); } finally { await db.exec('ROLLBACK'); }
}

await transaction(async () => {
  await set('test.actor', A); await set('test.sector', S1); await set('test.lots', `${L1},${L2}`);
  check(await lots(), [L1, L2], 'primeira leitura');
  await set('test.lots', L3); // mudança externa entre comandos da mesma requisição somente-leitura
  check(await lots(), [L1, L2], 'segunda leitura usa o cache da transação');
  check(await calls(), 1, 'cálculo original executado uma única vez');
  check((await db.query('SELECT private.consulta_com_set() n')).rows[0].n, 2, 'função com SET próprio lê o cache');
  check(await lots(), [L1, L2], 'cache sobrevive à saída de função com SET');
  check(await calls(), 1, 'sem recálculo após a função com SET');

  await set('test.actor', B);
  check(await lots(), [L3], 'outro usuário na mesma transação recalcula');
  await set('test.sector', S2); await set('test.lots', L1);
  check(await lots(), [L1], 'outro setor recalcula');
  check(await calls(), 3, 'uma execução por usuário e setor');
});

await transaction(async () => {
  await set('test.actor', A); await set('test.sector', S1); await set('test.lots', L1);
  check(await lots(), [L1], 'nova transação não herda cache anterior');
  check(await calls(), 1, 'nova transação recalcula');
  await db.exec('INSERT INTO private.writes VALUES (1)');
  await set('test.lots', L2);
  check(await lots(), [L2], 'após gravar, enxerga a mudança imediatamente');
  await set('test.lots', L3);
  check(await lots(), [L3], 'após gravar, nunca usa cache');
  check(await calls(), 3, 'cada leitura após gravação recalcula');
});

await transaction(async () => {
  await set('test.actor', A); await set('test.sector', S1); await set('test.lots', '');
  check(await lots(), [], 'conjunto vazio');
  await set('test.lots', L1);
  check(await lots(), [], 'conjunto vazio também fica em cache');
  check(await calls(), 1, 'conjunto vazio calculado uma vez');
});

await transaction(async () => {
  await set('test.actor', ''); await set('test.lots', L1);
  check(await lots(), [], 'sem usuário não retorna lotes');
  check(await calls(), 0, 'sem usuário não executa o cálculo');
});

await transaction(async () => {
  await set('test.actor', A); await set('test.sector', S1); await set('test.lots', L1);
  check(await lots(), [L1], 'leitura antes da chave forjada');
  // Um valor externo com a chave errada nunca é aceito.
  await set('leoflow.readable_lot_ids_v1', `${A}|${S1}|0|0=${L3}`);
  check(await lots(), [L1], 'valor sem a chave da transação é ignorado');
});

await db.close();
console.log(JSON.stringify({ ok: true, checks }));
