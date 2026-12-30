// Lotes marcados no relatório manual chegam às fontes automáticas (v3) só dentro da lista de lotes de quem recebe.
// Postgres em memória (PGlite): só as dependências mínimas das duas funções, nenhum dado real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const sector = '11111111-1111-1111-1111-111111111111';
const lotsJson = JSON.stringify([{ batch_id: 'b1', code: '16153', cells: [], customer: 'PRIVADO' }, { batch_id: 'b2', code: '16189', cells: [] }]);

async function database() {
  const db = new PGlite();
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA private;
    CREATE TABLE private.manual_daily_reports (sector_id uuid, productive_date date, body jsonb);
    CREATE TABLE public.cells (id uuid PRIMARY KEY, name text, active boolean);
    CREATE TABLE public.sector_cells (sector_id uuid, cell_id uuid);
    INSERT INTO public.cells VALUES ('22222222-2222-2222-2222-222222222222', 'Corte', true);
    INSERT INTO public.sector_cells VALUES ('${sector}', '22222222-2222-2222-2222-222222222222');
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql AS $$ SELECT '${sector}'::uuid $$;
    CREATE FUNCTION private.telegram_service_guard() RETURNS void LANGUAGE sql AS $$ SELECT $$;
    CREATE FUNCTION private.report_lots_in_operation_v1(p_sector uuid, p_date date) RETURNS jsonb LANGUAGE sql AS $$ SELECT '${lotsJson}'::jsonb $$;
    CREATE FUNCTION public.telegram_manual_report_v2(p_date date, p_details boolean DEFAULT false) RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('id', 'r1', 'report', jsonb_build_object('date', p_date), 'absences', '[]'::jsonb) $$;
    CREATE FUNCTION public.report_recipient_manual_source_v2(p_actor uuid, p_sector uuid, p_profile uuid, p_contact uuid, p_date date, p_cells text[], p_shifts text[]) RETURNS jsonb LANGUAGE sql AS $$
      SELECT jsonb_build_object('id', 'r1', 'report', jsonb_build_object('date', p_date), 'absences', '[]'::jsonb) $$;
  `);
  // Estado anterior: as duas fontes como estão na produção.
  for (const file of ['../../supabase/migrations/20261223060000_report_lots_in_operation_v1.sql', '../../supabase/migrations/20261223070000_report_lots_open_v1.sql']) {
    const sql = await read(file);
    for (const name of ['public.telegram_manual_report_v3(', 'public.report_recipient_manual_source_v3(']) {
      const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}`);
      if (start >= 0) await db.exec(sql.slice(start, sql.indexOf('END $$;', start) + 'END $$;'.length));
    }
  }
  return db;
}
const value = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const telegram = db => value(db, "SELECT public.telegram_manual_report_v3('2026-12-28', true)");
const recipient = (db, cells = ['Corte']) => value(db, "SELECT public.report_recipient_manual_source_v3(NULL, $1, NULL, NULL, '2026-12-28', $2, ARRAY['1º Turno'])", [sector, cells]);

test('as fontes v3 devolvem os lotes marcados, só os da lista, sem repetir e na ordem marcada; a reversão volta ao que era', async () => {
  const db = await database();
  try {
    await db.query('INSERT INTO private.manual_daily_reports VALUES ($1, $2, $3)', [sector, '2026-12-28', JSON.stringify({ productionLots: [
      { batch_id: 'b2', code: '16189' }, { batch_id: 'b1', code: ' 16153 ' }, { batch_id: 'b2', code: '16189' }, { batch_id: 'bx', code: '99999' }, 'lixo'] })]);
    const before = await telegram(db);
    assert.equal(before.productionLots, undefined);
    await db.exec(await read('../../supabase/migrations/20261228200000_manual_report_production_lots_v1.sql'));
    assert.deepEqual((await telegram(db)).productionLots, [{ code: '16189' }, { code: '16153' }]);
    assert.deepEqual((await recipient(db)).productionLots, [{ code: '16189' }, { code: '16153' }]);
    // Quem não recebe todas as células não recebe lote sem leitura, e então também não recebe a marca.
    await db.exec("INSERT INTO public.cells VALUES ('33333333-3333-3333-3333-333333333333', 'Bordo', true); INSERT INTO public.sector_cells VALUES ('" + sector + "', '33333333-3333-3333-3333-333333333333');");
    const partial = await recipient(db, ['Corte']);
    assert.deepEqual([partial.lots, partial.productionLots], [[], []]);
    // Dia sem relatório salvo ou relatório sem marca: lista vazia, o resto igual.
    await db.exec('DELETE FROM private.manual_daily_reports');
    const empty = await telegram(db);
    assert.deepEqual(empty.productionLots, []);
    assert.deepEqual({ ...empty, productionLots: undefined }, { ...before, productionLots: undefined });
    for (const role of ['anon', 'authenticated']) assert.equal(await value(db, `SELECT has_function_privilege('${role}', 'private.report_production_lots_v1(uuid,date,jsonb)', 'EXECUTE')`), false);
    await db.exec(await read('../../supabase/rollbacks/20261228200000_manual_report_production_lots_v1.sql'));
    assert.equal((await telegram(db)).productionLots, undefined);
    assert.equal(await value(db, "SELECT to_regprocedure('private.report_production_lots_v1(uuid,date,jsonb)')"), null);
    await db.exec(await read('../../supabase/migrations/20261228200000_manual_report_production_lots_v1.sql'));
    assert.deepEqual((await telegram(db)).productionLots, []);
  } finally { await db.close(); }
});

// Na produção a função tinha outro dono e as fontes automáticas paravam em "permission denied".
test('as fontes v3 voltam a ler os lotes marcados quando a função tinha outro dono', async () => {
  const db = await database();
  try {
    await db.query('INSERT INTO private.manual_daily_reports VALUES ($1, $2, $3)', [sector, '2026-12-28', JSON.stringify({ productionLots: [{ batch_id: 'b1', code: '16153' }] })]);
    await db.exec(await read('../../supabase/migrations/20261228200000_manual_report_production_lots_v1.sql'));
    // O papel das migrações fica sem acesso à função, que continua com quem a criou.
    await db.exec(`CREATE ROLE migracoes; ALTER SCHEMA private OWNER TO migracoes; GRANT CREATE ON SCHEMA public TO migracoes;
      GRANT SELECT ON ALL TABLES IN SCHEMA private TO migracoes; GRANT SELECT ON ALL TABLES IN SCHEMA public TO migracoes;
      ALTER FUNCTION public.telegram_manual_report_v3(date,boolean) OWNER TO migracoes;
      ALTER FUNCTION public.report_recipient_manual_source_v3(uuid,uuid,uuid,uuid,date,text[],text[]) OWNER TO migracoes;`);
    await assert.rejects(telegram(db), /permission denied for function report_production_lots_v1/);
    await assert.rejects(recipient(db), /permission denied for function report_production_lots_v1/);
    await db.exec('SET ROLE migracoes');
    await db.exec(await read('../../supabase/migrations/20261230122000_report_production_lots_owner_v1.sql'));
    await db.exec('RESET ROLE');
    assert.deepEqual((await telegram(db)).productionLots, [{ code: '16153' }]);
    assert.deepEqual((await recipient(db)).productionLots, [{ code: '16153' }]);
    for (const role of ['anon', 'authenticated', 'service_role']) {
      assert.equal(await value(db, "SELECT has_function_privilege($1, 'private.report_production_lots_v1(uuid,date,jsonb)', 'EXECUTE')", [role]), false);
    }
  } finally { await db.close(); }
});
