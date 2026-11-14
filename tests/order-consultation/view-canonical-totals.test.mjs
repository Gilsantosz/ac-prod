// Migração 20261114240000: com filtros padrões a primeira página usa os totais do
// resumo e não reconta o lote; com qualquer outro filtro o caminho é o anterior.
// As funções chamadas por get_order_consultation_view_v2 são substituídas por
// registradores que devolvem o que receberam. A igualdade com produção foi medida
// em 56 consultas reais (descrito no cabeçalho da migração).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const migration = await read('supabase/migrations/20261114240000_consultation_view_canonical_totals_v1.sql');
const rollback = await read('supabase/rollbacks/20261114240000_consultation_view_canonical_totals_v1.sql');
const db = new PGlite();
let checks = 0;
const same = (a, b, label) => { assert.deepEqual(a, b, label); checks += 1; };
const T = '00000000-0000-4000-8000-000000000001';

await db.exec(`
CREATE SCHEMA private;
CREATE TABLE public.calls(fn text, include_totals boolean);
CREATE FUNCTION public.get_order_consultation_summary_v2(p_kind text, p_id uuid) RETURNS jsonb LANGUAGE sql AS $$
 SELECT CASE WHEN p_kind = 'none' THEN '{"found":false,"revision":"r0"}'::jsonb ELSE
  jsonb_build_object('found',true,'revision','r1','official_import', CASE WHEN p_kind='general_lot' THEN '{"id":1}'::jsonb END,
   'summary_by_population', jsonb_build_object('original', jsonb_build_object('records',3033,'quantity',3040.5),
     'replacement', jsonb_build_object('records',4,'quantity',4))) END $$;
CREATE FUNCTION public.list_order_consultation_pieces_v2(p_kind text, p_id uuid, p_revision text, p_after uuid, p_limit integer, p_filters jsonb, p_include_totals boolean)
 RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
  INSERT INTO public.calls VALUES ('pieces', p_include_totals);
  RETURN jsonb_build_object('revision',p_revision,'rows','[1,2]'::jsonb,'has_more',false,'next_after',null,
   'filtered_records', CASE WHEN p_include_totals THEN CASE WHEN coalesce(p_filters->>'population','original')='replacement' THEN 4 ELSE 3033 END END,
   'filtered_quantity', CASE WHEN p_include_totals THEN CASE WHEN coalesce(p_filters->>'population','original')='replacement' THEN 4 ELSE 3040.5 END END);
 END $$;
CREATE FUNCTION public.list_order_consultation_missing_v2(p_id uuid, p_revision text, p_after text, p_limit integer, p_filters jsonb, p_include_totals boolean)
 RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN INSERT INTO public.calls VALUES ('missing', p_include_totals); RETURN '{"rows":[],"filtered_records":9}'::jsonb; END $$;
`);
await db.exec(rollback);   // estado de produção
const view = async (kind, filters, missing = false, after = null) => {
  await db.exec('DELETE FROM public.calls');
  const result = (await db.query('SELECT public.get_order_consultation_view_v2($1,$2,$3::jsonb,$4,$5,50) r', [kind, T, JSON.stringify(filters), missing, after])).rows[0].r;
  const calls = (await db.query('SELECT fn, include_totals FROM public.calls')).rows;
  return { result, calls };
};
const cases = [
  ['general_lot', {}], ['lot', {}], ['order', {}], ['general_lot', { population: 'replacement' }],
  ['general_lot', { routeMode: 'required' }], ['general_lot', { category: 'all', status: 'all', search: '', descriptionSearch: '  ' }],
  ['general_lot', { category: 'joinery' }], ['general_lot', { status: 'pending' }], ['general_lot', { search: 'BAS' }],
  ['general_lot', { descriptionSearch: 'porta' }], ['general_lot', { measure: { completed: [600] } }],
  ['general_lot', { population: 'xyz' }], ['none', {}],
];
const before = [];
for (const [kind, filters] of cases) before.push(await view(kind, filters));
before.push(await view('general_lot', {}, true));
before.push(await view('general_lot', {}, false, '00000000-0000-4000-8000-000000000009'));

await db.exec(migration);
const canonical = new Set([0, 1, 2, 3, 4, 5, 14]);
for (const [i, [kind, filters]] of cases.entries()) {
  const after = await view(kind, filters);
  same(after.result, before[i].result, `mesma resposta: ${kind} ${JSON.stringify(filters)}`);
  if (kind !== 'none') same(after.calls, [{ fn: 'pieces', include_totals: !canonical.has(i) }], `totais ${canonical.has(i) ? 'do resumo' : 'recontados'}: ${JSON.stringify(filters)}`);
}
const missingAfter = await view('general_lot', {}, true);
same(missingAfter.result, before[cases.length].result, 'faltantes sem mudança');
same(missingAfter.calls, [{ fn: 'missing', include_totals: true }], 'faltantes continuam contando');
const page2 = await view('general_lot', {}, false, '00000000-0000-4000-8000-000000000009');
same(page2.result, before[cases.length + 1].result, 'página seguinte com mesmos totais');
same(page2.calls, [{ fn: 'pieces', include_totals: false }], 'página seguinte usa o resumo');

await db.exec(migration);
assert.match((await db.query("SELECT prosrc FROM pg_proc WHERE proname='get_order_consultation_view_v2'")).rows[0].prosrc, /canonical_totals/); checks += 1;
await db.exec(rollback);
same((await db.query("SELECT md5(prosrc) m FROM pg_proc WHERE proname='get_order_consultation_view_v2'")).rows[0].m, '18b41fa935710af556506538cfae24a5', 'rollback restaura produção');
await db.exec("CREATE OR REPLACE FUNCTION public.get_order_consultation_view_v2(p_kind text, p_target_id uuid, p_filters jsonb DEFAULT '{}'::jsonb, p_missing boolean DEFAULT false, p_after text DEFAULT NULL::text, p_limit integer DEFAULT 50) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$");
await assert.rejects(db.exec(migration), /CONSULTATION_VIEW_CANONICAL_SOURCE_DRIFT/); checks += 1;
await db.exec('ROLLBACK');
console.log(JSON.stringify({ status: 'PASS', checks, engine: 'PGlite PostgreSQL', synthetic: true }));
await db.close();
