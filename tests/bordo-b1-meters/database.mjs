// Regressão local da migração 20261113150000 (Bordo em metros pelo B1).
// Usa a função real que grava a produção (20261109020000), a definição de
// set_pcp_image_edges lida de produção e a migração/rollback do repositório,
// sobre um esquema mínimo em PGlite. Nenhum dado real é usado.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const db = new PGlite();
let checks = 0;
const ok = (value, label) => { assert.ok(value, label); checks += 1; };
const same = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks += 1; };
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const BATCH = id(1), USER = id(900);

await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA private; CREATE SCHEMA sector_workspace; CREATE SCHEMA auth; CREATE SCHEMA extensions;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('test.uid', true), '')::uuid $$;
CREATE FUNCTION public.has_permission(text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
CREATE FUNCTION public.get_my_role() RETURNS text LANGUAGE sql STABLE AS $$ SELECT 'admin' $$;
CREATE FUNCTION public.production_metric_unit_for_cell(text, text, text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN lower($1) LIKE 'bord%' THEN 'meters' ELSE 'pieces' END $$;
CREATE FUNCTION public.production_metric_unit_label(text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN $1='meters' THEN 'metros' ELSE 'peças' END $$;
CREATE FUNCTION public.production_metric_name_for_unit(text, text) RETURNS text LANGUAGE sql IMMUTABLE AS $$ SELECT CASE WHEN $1='meters' THEN 'Metros de bordo' ELSE 'Peças' END $$;
CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY);
CREATE TABLE public.pcp_piece_images(id uuid PRIMARY KEY, batch_id uuid NOT NULL, file_key text NOT NULL, diagram_analysis jsonb NOT NULL DEFAULT '{"status":"pending"}');
CREATE TABLE public.pcp_import_rows(batch_id uuid NOT NULL, raw_cells jsonb, normalized_payload jsonb, barcode_normalized text, image_file_key_hash text);
CREATE TABLE public.production_lot_items(id uuid PRIMARY KEY, edge_meters numeric DEFAULT 0, sheet_count numeric DEFAULT 0, pieces_quantity numeric DEFAULT 1, covers_quantity numeric DEFAULT 0);
CREATE TABLE public.production_order_items(id uuid PRIMARY KEY, edge_meters numeric, sheet_count numeric, pieces_quantity numeric, covers_quantity numeric);
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, pcp_import_batch_id uuid, traceability_code text, legacy_production_lot_item_id uuid);
CREATE TABLE public.production_stage_readings(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), lot_id uuid, item_id uuid, step_name text, client_event_id uuid, created_at timestamptz DEFAULT now());
CREATE TABLE public.pcp_import_logs(import_file_id uuid, user_id uuid, action text, message text, severity text, metadata_json jsonb);
CREATE TABLE public.production_entries(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), cell text, operation_name text, process_step text, client_event_id uuid, order_item_id uuid,
  source text, entry_mode text, is_manual boolean DEFAULT false, approval_status text DEFAULT 'valid', correction_of uuid, corrected_at timestamptz,
  metric_unit text, metric_unit_label text, metric_name text, target numeric DEFAULT 0, planned_target numeric DEFAULT 0, planned_capacity numeric DEFAULT 0,
  produced numeric DEFAULT 0, realized_quantity numeric DEFAULT 0, edge_meters numeric DEFAULT 0, sheet_count numeric DEFAULT 0,
  covers_quantity numeric DEFAULT 0, pieces_quantity numeric DEFAULT 0, difference_quantity numeric, efficiency_percent numeric);
CREATE VIEW sector_workspace.promob_import_batches AS SELECT * FROM public.promob_import_batches;
CREATE VIEW sector_workspace.pcp_import_rows AS SELECT * FROM public.pcp_import_rows;
CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces;
CREATE VIEW sector_workspace.production_lot_items AS SELECT * FROM public.production_lot_items;
CREATE VIEW sector_workspace.production_order_items AS SELECT * FROM public.production_order_items;
CREATE VIEW sector_workspace.production_stage_readings AS SELECT * FROM public.production_stage_readings;
`);
await db.exec(await read('supabase/migrations/20261109020000_collection_entry_metric_lookup_v1.sql'));
await db.exec('CREATE TRIGGER trg_enrich_production_entry_metric BEFORE INSERT OR UPDATE ON public.production_entries FOR EACH ROW EXECUTE FUNCTION public.enrich_production_entry_metric()');
await db.exec(await read('tests/bordo-b1-meters/fixtures/set_pcp_image_edges.production-20261113.sql'));
await db.exec(`SELECT set_config('test.uid','${USER}',false)`);

// Lote com quatro peças e seus desenhos. Linha PCP: [5]=largura, [6]=altura, [23]=arquivo do desenho.
const piece = async (n, width, height, file) => {
  const cells = Array(24).fill(''); cells[5] = String(width); cells[6] = String(height); cells[23] = `C:\\desenhos\\${file}`;
  await db.query('INSERT INTO public.production_lot_items(id) VALUES($1)', [id(100 + n)]);
  await db.query('INSERT INTO public.production_pieces VALUES($1,$2,$3,$4)', [id(200 + n), BATCH, `0000000${n}`, id(100 + n)]);
  await db.query('INSERT INTO public.pcp_import_rows VALUES($1,$2,$3,$4,md5($5))', [BATCH, JSON.stringify(cells), '{}', `0000000${n}`, file.toUpperCase()]);
};
const image = (n, file) => db.query('INSERT INTO public.pcp_piece_images(id,batch_id,file_key) VALUES($1,$2,$3)', [id(300 + n), BATCH, file.toUpperCase()]);
// A projeção da coleta (Collection Fabric v3) grava 1 peça com realized_quantity=1.
const collect = async (n, extra = {}) => {
  const event = id(400 + n + (extra.offset || 0));
  await db.query('INSERT INTO public.production_stage_readings(item_id,step_name,client_event_id) VALUES($1,$2,$3)', [id(100 + n), 'edge', event]);
  const row = { cell: 'Bordo', operation_name: 'edge', process_step: 'edge', client_event_id: event, source: 'collection_fabric_v3',
    entry_mode: 'automatic', metric_unit: 'meters', produced: 1, realized_quantity: 1, pieces_quantity: 1, ...extra.row };
  const keys = Object.keys(row);
  return (await db.query(`INSERT INTO public.production_entries(${keys.join(',')}) VALUES(${keys.map((_, i) => `$${i + 1}`).join(',')}) RETURNING id`, keys.map(k => row[k]))).rows[0].id;
};
const entry = async entryId => {
  const r = (await db.query('SELECT metric_unit u, produced::float p, pieces_quantity::float q, realized_quantity::float r, edge_meters::float m FROM public.production_entries WHERE id=$1', [entryId])).rows[0];
  return { unit: r.u, produced: r.p, pieces: r.q, realized: r.r, meters: r.m };
};
const edges = (n, sides, status = 'detected', axis = 0) => db.query('SELECT public.set_pcp_image_edges($1,$2::text[],$3,$4) AS a', [id(300 + n), sides, axis, status]);

await db.query('INSERT INTO public.promob_import_batches VALUES($1)', [BATCH]);
await piece(1, 600, 400, 'p1.png'); await piece(2, 1000, 500, 'p2.png'); await piece(3, 800, 300, 'p3.png'); await piece(4, 700, 350, 'p4.png');

// 1. Peça coletada sem desenho carregado: 1 peça produzida, nenhum metro de bordo.
const early1 = await collect(1);
const early2 = await collect(2);
const early3 = await collect(3);
same(await entry(early1), { unit: 'meters', produced: 1, pieces: 1, realized: 1, meters: 0 }, 'sem desenho: uma peça e zero metro de bordo');

// Lançamentos que nunca podem ser reescritos pelo recálculo.
const manual = await collect(1, { offset: 50, row: { source: 'manual', entry_mode: 'manual', is_manual: true, realized_quantity: 12.5, edge_meters: 12.5, produced: 12 } });
const corrected = await collect(1, { offset: 60, row: { corrected_at: new Date().toISOString(), realized_quantity: 3, edge_meters: 3 } });
const rejected = await collect(1, { offset: 70, row: { approval_status: 'rejected' } });

// A migração precisa da função; antes dela, analisar o desenho não reescreve nada (comportamento anterior).
await image(3, 'p3.png');
await edges(3, ['top']);
same((await entry(early3)).meters, 0, 'antes da migração o histórico não era recalculado');

const migration = await read('supabase/migrations/20261113150000_bordo_b1_meters_recalculation_v1.sql');
const rollback = await read('supabase/rollbacks/20261113150000_bordo_b1_meters_recalculation_v1.sql');
await db.exec(migration);
await db.exec(migration);
ok((await db.query("SELECT pg_get_functiondef('public.set_pcp_image_edges(uuid,text[],integer,text)'::regprocedure) d")).rows[0].d
  .split('recalculate_edge_entries_for_items_v1').length === 2, 'reaplicar a migração não duplica o trecho');

// 2. O desenho chega depois da coleta: B1 em cima e à esquerda de 600 x 400 mm = 1,0 m.
await image(1, 'p1.png');
const analysis = (await edges(1, ['top', 'left'])).rows[0].a;
same(Number(analysis.meters_per_piece), 1, 'metros da peça calculados pelos lados com B1');
same(await entry(early1), { unit: 'meters', produced: 1, pieces: 1, realized: 1, meters: 1 }, 'coleta anterior passa a mostrar os metros reais');
same(await entry(early2), { unit: 'meters', produced: 1, pieces: 1, realized: 1, meters: 0 }, 'outra peça do lote, ainda sem desenho, não muda');
same(await entry(manual), { unit: 'meters', produced: 12, pieces: 1, realized: 12.5, meters: 12.5 }, 'lançamento manual intacto');
same(await entry(corrected), { unit: 'meters', produced: 1, pieces: 1, realized: 3, meters: 3 }, 'lançamento corrigido intacto');
same((await entry(rejected)).meters, 0, 'leitura rejeitada intacta');

// 3. Quatro lados de 1000 x 500 mm = 3,0 m; valores decimais são preservados.
await image(2, 'p2.png');
await edges(2, ['top', 'bottom', 'left', 'right']);
same(await entry(early2), { unit: 'meters', produced: 1, pieces: 1, realized: 3, meters: 3 }, 'quatro lados somados em metros');
await edges(3, ['left'], 'reviewed');
same(await entry(early3), { unit: 'meters', produced: 1, pieces: 1, realized: 0.3, meters: 0.3 }, 'conferência posterior corrige a coleta (0,3 m)');

// 4. Conferência muda os lados: a coleta acompanha; sem B1 volta a ser só a peça.
await edges(1, ['top'], 'reviewed');
same(await entry(early1), { unit: 'meters', produced: 1, pieces: 1, realized: 0.6, meters: 0.6 }, 'lados revistos recalculam a coleta');
await edges(1, [], 'reviewed');
same(await entry(early1), { unit: 'meters', produced: 1, pieces: 1, realized: 1, meters: 0 }, 'desenho sem B1: uma peça, zero metro');

// 5. Coleta feita depois do desenho analisado já entra em metros (regra existente).
await image(4, 'p4.png');
await edges(4, ['top', 'bottom']);
same(await entry(await collect(4)), { unit: 'meters', produced: 1, pieces: 1, realized: 1.4, meters: 1.4 }, 'coleta posterior ao desenho grava os metros na hora');

// 6. Célula em peças nunca recebe metros.
const pieces = await collect(2, { offset: 80, row: { cell: 'Furação', operation_name: 'drill', process_step: 'drill', metric_unit: 'pieces' } });
await edges(2, ['top'], 'reviewed');
same(await entry(pieces), { unit: 'pieces', produced: 1, pieces: 1, realized: 1, meters: 0 }, 'outras células não são tocadas');
same(await entry(early2), { unit: 'meters', produced: 1, pieces: 1, realized: 1, meters: 1 }, 'bordo da mesma peça acompanha a revisão');

// 6b. Recusa do guarda de setor numa coleta não derruba a análise do desenho.
await db.exec(`CREATE FUNCTION public.test_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF current_setting('test.deny', true)='on' THEN RAISE EXCEPTION 'WORKSPACE_WRITE_DENIED' USING errcode='42501'; END IF; RETURN NEW; END $$;
  CREATE TRIGGER ws_sector_write_guard BEFORE UPDATE ON public.production_entries FOR EACH ROW EXECUTE FUNCTION public.test_guard();
  SELECT set_config('test.deny','on',false)`);
const denied = (await edges(3, ['top', 'bottom'], 'reviewed')).rows[0].a;
same(Number(denied.meters_per_piece), 1.6, 'desenho analisado mesmo com a coleta recusada pelo guarda');
same((await entry(early3)).meters, 0.3, 'coleta recusada fica como estava');
same((await db.query("SELECT count(*)::int n FROM public.pcp_import_logs WHERE action='PCP_IMAGE_B1_RECALC_DENIED'")).rows[0].n, 1, 'recusa registrada no log do PCP');
await db.exec("SELECT set_config('test.deny','off',false)");
await edges(3, ['top', 'bottom'], 'reviewed');
same((await entry(early3)).meters, 1.6, 'nova conferência recalcula quando o guarda permite');
await db.exec('DROP TRIGGER ws_sector_write_guard ON public.production_entries');

// 7. Chamadas vazias e sem privilégio para clientes.
same((await db.query('SELECT private.recalculate_edge_entries_for_items_v1(NULL) n')).rows[0].n, 0, 'lista vazia não faz nada');
same((await db.query("SELECT has_function_privilege('authenticated','private.recalculate_edge_entries_for_items_v1(uuid[])','execute') p")).rows[0].p, false, 'cliente autenticado não executa o recálculo');
ok((await db.query("SELECT 1 FROM pg_indexes WHERE indexname='idx_stage_readings_item_client_event'")).rows.length === 1, 'índice de leituras por item criado');

// 8. Rollback restaura a função de produção byte a byte e preserva os metros já gravados.
const before = (await db.query("SELECT md5(prosrc) m FROM pg_proc WHERE proname='set_pcp_image_edges'")).rows[0].m;
await db.exec(rollback);
await db.exec((await read('tests/bordo-b1-meters/fixtures/set_pcp_image_edges.production-20261113.sql')).replace('public.set_pcp_image_edges(', 'public.set_pcp_image_edges_reference('));
const restored = (await db.query("SELECT (SELECT md5(prosrc) FROM pg_proc WHERE proname='set_pcp_image_edges') = (SELECT md5(prosrc) FROM pg_proc WHERE proname='set_pcp_image_edges_reference') same")).rows[0].same;
ok(restored, 'rollback devolve exatamente a definição de produção');
ok(before !== (await db.query("SELECT md5(prosrc) m FROM pg_proc WHERE proname='set_pcp_image_edges'")).rows[0].m, 'a migração havia alterado a função');
same((await db.query("SELECT count(*)::int n FROM pg_proc WHERE proname='recalculate_edge_entries_for_items_v1'")).rows[0].n, 0, 'função de recálculo removida');
same((await entry(early2)).meters, 1, 'metros já recalculados permanecem após o rollback');
await db.exec(rollback);
await db.exec(migration);
ok(true, 'rollback idempotente e migração reaplicável');

// 9. Definição divergente aborta sem alterar nada.
await db.exec(rollback);
await db.exec("CREATE OR REPLACE FUNCTION public.set_pcp_image_edges(p_image_id uuid, p_sides text[], p_horizontal_axis integer, p_status text DEFAULT 'reviewed') RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$");
await assert.rejects(db.exec(migration), /BORDO_B1_RECALCULATION_SOURCE_DRIFT/); checks += 1;
await db.exec('ROLLBACK');
same((await db.query("SELECT count(*)::int n FROM pg_proc WHERE proname='recalculate_edge_entries_for_items_v1'")).rows[0].n, 0, 'migração abortada não deixa resíduo');

console.log(JSON.stringify({ status: 'PASS', checks, engine: 'PGlite PostgreSQL', synthetic: true }));
await db.close();
