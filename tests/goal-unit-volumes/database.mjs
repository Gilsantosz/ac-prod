// Banco local embutido: sem rede, sem credencial e sem dado real. Monta só o que as duas migrações de
// volumes tocam, com as funções tiradas das migrações do repositório, e aplica, repete e desfaz.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const read = (file) => fs.readFile(new URL('../../' + file, import.meta.url), 'utf8');
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const rows = async (sql, params) => (await db.query(sql, params)).rows;
const cut = (text, from, to) => { const start = text.indexOf(from); assert.ok(start >= 0, `trecho não encontrado: ${from}`); return text.slice(start, text.indexOf(to, start) + to.length); };

const ACTOR = '00000000-0000-4000-8000-000000000001', SECTOR = '00000000-0000-4000-8000-000000000010';
const PACK = '00000000-0000-4000-8000-000000000020', COVERS = '00000000-0000-4000-8000-000000000021';
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA auth;CREATE SCHEMA extensions;CREATE SCHEMA sector_workspace;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '${ACTOR}'::uuid$$;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT '${SECTOR}'::uuid$$;
CREATE FUNCTION private.sector_can_read(uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION private.ws_matches(text,jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION private.hr_employee_in_sector(uuid,uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION public.profile_can_access_cell(text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE TABLE public.sectors(id uuid PRIMARY KEY,name text,active boolean DEFAULT true);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,role text,active boolean DEFAULT true,permissions jsonb DEFAULT '{}');
CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean DEFAULT true);
CREATE TABLE public.sector_cells(sector_id uuid,cell_id uuid);
CREATE TABLE public.hr_employees(id uuid PRIMARY KEY,name text,corporate_id text,active boolean DEFAULT true,sector_id uuid,operator_id uuid);
CREATE TABLE public.operators(id uuid PRIMARY KEY,name text,registration text,active boolean DEFAULT true);
CREATE TABLE public.sector_operators(sector_id uuid,operator_id uuid);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY,name text,cell_name text,metric_unit text,active boolean DEFAULT true);
CREATE TABLE public.system_audit_logs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),action text NOT NULL,entity text,entity_id text,metadata jsonb,success boolean,created_at timestamptz DEFAULT clock_timestamp());
CREATE TABLE public.production_entries(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),date date,shift text,cell text,hour text,produced integer DEFAULT 0,operator text,notes text,created_by uuid,source text,entry_mode text,is_manual boolean,approval_status text DEFAULT 'valid',traceability_status text,
 metric_unit text CONSTRAINT production_entries_metric_unit_check CHECK(metric_unit IS NULL OR metric_unit IN ('sheets','meters','pieces','covers')),metric_unit_label text,metric_name text,unit_of_measure text,
 target numeric DEFAULT 0,planned_target numeric DEFAULT 0,planned_capacity numeric DEFAULT 0,realized_quantity numeric DEFAULT 0,difference_quantity numeric,efficiency_percent numeric,edge_meters numeric DEFAULT 0,sheet_count numeric DEFAULT 0,pieces_quantity numeric DEFAULT 0,covers_quantity numeric DEFAULT 0,
 order_item_id uuid,operation_name text,process_step text,lot_id uuid,lot_code text,load_number text,order_number text,customer_name text,customer_legal_name text,environment_name text,
 machine_id uuid,machine_name text,product_name text,client_event_id text,updated_at timestamptz,correction_reason text,corrected_by text,corrected_at timestamptz);
CREATE TABLE public.production_daily_goals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),date date NOT NULL,shift text NOT NULL,cell_name text NOT NULL,metric_unit text NOT NULL CONSTRAINT production_daily_goals_metric_unit_check CHECK(metric_unit IN ('sheets','meters','pieces','covers')),metric_unit_label text NOT NULL,metric_name text NOT NULL,target numeric DEFAULT 0,UNIQUE(date,shift,cell_name,metric_unit));
CREATE TABLE public.production_machine_goals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),date date NOT NULL,machine_id uuid,metric_unit text NOT NULL CONSTRAINT production_machine_goals_metric_unit_check CHECK(metric_unit IN ('sheets','meters','pieces','covers')),target numeric DEFAULT 0);
CREATE TABLE sector_workspace.production_stage_readings(client_event_id text,item_id uuid,created_at timestamptz);
CREATE TABLE sector_workspace.production_lot_items(id uuid,sheet_count numeric,edge_meters numeric,pieces_quantity numeric,covers_quantity numeric);
CREATE TABLE sector_workspace.production_order_items(id uuid,sheet_count numeric,edge_meters numeric,pieces_quantity numeric,covers_quantity numeric);
CREATE TABLE sector_workspace.production_pieces(pcp_import_batch_id uuid,traceability_code text,legacy_production_lot_item_id uuid);
CREATE TABLE sector_workspace.pcp_import_rows(batch_id uuid,barcode_normalized text,raw_cells jsonb,normalized_payload jsonb);
CREATE TABLE public.pcp_piece_images(batch_id uuid,file_key text,diagram_analysis jsonb);
CREATE TABLE counter(cell text,metric_unit text,quantity numeric,PRIMARY KEY(cell,metric_unit));
CREATE FUNCTION public.adjust_production_realtime_counter(date,uuid,text,text,text,text,text,p_cell text,uuid,text,p_unit text,text,numeric,p_quantity numeric,numeric,numeric,numeric) RETURNS void LANGUAGE sql AS $$
 INSERT INTO public.counter VALUES(p_cell,p_unit,p_quantity) ON CONFLICT(cell,metric_unit) DO UPDATE SET quantity=public.counter.quantity+excluded.quantity$$;
INSERT INTO sectors VALUES('${SECTOR}','Setor de teste');INSERT INTO profiles VALUES('${ACTOR}','Supervisor A','admin');
INSERT INTO cells VALUES('${PACK}','Embalagem'),('${COVERS}','Capas Fechadas');INSERT INTO sector_cells SELECT '${SECTOR}',id FROM cells;`);

const base = await read('supabase/migrations/022_production_goals_units_daily_summary.sql');
for (const name of ['production_metric_unit_label', 'production_metric_name_for_unit', 'production_metric_unit_for_cell']) await db.exec(cut(base, `CREATE OR REPLACE FUNCTION public.${name}(`, '\n$$;'));
await db.exec(cut(await read('supabase/migrations/20261109020000_collection_entry_metric_lookup_v1.sql'), 'CREATE OR REPLACE FUNCTION public.enrich_production_entry_metric()', '$function$;'));
await db.exec(cut(await read('supabase/migrations/20260928035150_collection_work_teams.sql'), 'CREATE FUNCTION public.gamification_quantity_v1(', '\n$fn$;'));
await db.exec(cut(await read('supabase/migrations/023_realtime_machine_fast_collection.sql'), 'CREATE OR REPLACE FUNCTION public.sync_realtime_counter_from_production_entry()', '\n$$;')
  // Como 20261123022050 deixou em produção: medida física vale mesmo zerada.
  .replace('v_qty := COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0);', "v_qty := CASE WHEN OLD.metric_unit IN ('meters', 'sheets', 'covers') THEN COALESCE(OLD.realized_quantity, 0) ELSE COALESCE(NULLIF(OLD.realized_quantity, 0), OLD.produced, 0) END;")
  .replace('v_qty := COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0);', "v_qty := CASE WHEN NEW.metric_unit IN ('meters', 'sheets', 'covers') THEN COALESCE(NEW.realized_quantity, 0) ELSE COALESCE(NULLIF(NEW.realized_quantity, 0), NEW.produced, 0) END;"));
await db.exec(`CREATE TRIGGER trg_enrich BEFORE INSERT OR UPDATE ON public.production_entries FOR EACH ROW EXECUTE FUNCTION public.enrich_production_entry_metric();
CREATE TRIGGER trg_counter AFTER INSERT OR UPDATE OR DELETE ON public.production_entries FOR EACH ROW EXECUTE FUNCTION public.sync_realtime_counter_from_production_entry();`);
await db.exec(await read('supabase/changes/manual_daily_production_report.sql'));

const functions = () => rows(`SELECT p.oid::regprocedure::text fn,md5(pg_get_functiondef(p.oid)) hash FROM pg_proc p WHERE p.proname IN ('production_metric_unit_label','production_metric_name_for_unit','enrich_production_entry_metric','sync_realtime_counter_from_production_entry','gamification_quantity_v1','manual_daily_report') ORDER BY 1`);
const report = async (date, amount, revision = 0) => (await rows('SELECT public.manual_daily_report_v1($1::date,$2::jsonb,$3,gen_random_uuid()) r', [date, JSON.stringify({ date, shift: '1º Turno', supervisors: { '1º Turno': 'Supervisor A' }, notes: '', absences: [], rows: [
  { key: 'emb', cell_id: PACK, values: { '1º Turno': '11' }, total: '11' }, { key: 'emb_capas', cell_id: COVERS, unit: 'covers', values: { '1º Turno': amount }, total: amount }] }), revision]))[0].r;
const entries = () => rows(`SELECT date::text,cell,metric_unit unit,metric_unit_label label,metric_name name,realized_quantity::float realized,covers_quantity::float covers,produced FROM production_entries ORDER BY date,cell`);
const units = () => rows(`SELECT r.productive_date::text date,x->>'unit' unit FROM private.manual_daily_reports r,jsonb_array_elements(r.body->'rows') x WHERE x->>'key'='emb_capas' ORDER BY 1`);
const counter = async () => Object.fromEntries((await rows(`SELECT cell||'/'||metric_unit k,quantity::float q FROM counter WHERE quantity<>0 ORDER BY 1`)).map((row) => [row.k, row.q]));
const goal = (date, unit, cell = 'Capas Fechadas') => db.query(`INSERT INTO production_daily_goals(date,shift,cell_name,metric_unit,metric_unit_label,metric_name,target) VALUES($1,'1º Turno',$2,$3,$3,'x',20)`, [date, cell, unit]);
const goals = () => rows('SELECT date::text,cell_name cell,metric_unit unit,metric_name name FROM production_daily_goals ORDER BY date,cell_name,metric_unit');
const pack = (date) => ({ date, cell: 'Embalagem', unit: 'pieces', label: 'peças', name: 'Peças embaladas', realized: 11, covers: 0, produced: 11 });
const covers = (date, amount) => ({ date, cell: 'Capas Fechadas', unit: 'covers', label: 'capas', name: 'Capas expedidas', realized: amount, covers: amount, produced: 0 });
const volumes = (date, amount) => ({ ...covers(date, amount), unit: 'volumes', label: 'volumes', name: 'Volumes fechados' });

// Antes: capas, e a meta em volumes é recusada.
await report('2001-01-01', '15');
await goal('2001-01-01', 'covers'); await goal('2001-01-01', 'covers', 'ATR'); await goal('2001-01-01', 'pieces');
await assert.rejects(goal('2001-01-02', 'volumes'), /metric_unit_check/); checks++;
same(await entries(), [covers('2001-01-01', 15), pack('2001-01-01')], 'antes: capas');
const before = await functions(), originalGoals = await goals();

const accept = await read('supabase/migrations/20261228230000_goal_unit_volumes_v1.sql'), acceptBack = await read('supabase/rollbacks/20261228230000_goal_unit_volumes_v1.sql');
const move = await read('supabase/migrations/20261228230100_closed_covers_in_volumes_v1.sql'), moveBack = await read('supabase/rollbacks/20261228230100_closed_covers_in_volumes_v1.sql');

// Primeira: aceita a unidade sem mudar o que está gravado nem o que o relatório grava.
await db.exec(accept);
const accepted = await functions();
assert.ok(accepted.every((row, index) => row.hash !== before[index].hash), 'as seis funções mudam'); checks++;
await db.exec(accept); same(await functions(), accepted, 'repetir não muda as funções');
await report('2001-01-02', '4');
same((await entries()).map((row) => row.unit), ['covers', 'pieces', 'covers', 'pieces'], 'o relatório segue em capas até a segunda');
await goal('2001-01-02', 'volumes'); await db.exec(`INSERT INTO production_machine_goals(date,metric_unit,target) VALUES('2001-01-02','volumes',5)`);
await assert.rejects(goal('2001-01-02', 'caixas'), /metric_unit_check/); checks++;
await goal('2001-01-02', 'covers'); // convive com a meta em volumes do mesmo dia

// Segunda: catálogo e histórico em volumes, com o mesmo número.
await db.exec(move);
const moved = [volumes('2001-01-01', 15), pack('2001-01-01'), volumes('2001-01-02', 4), pack('2001-01-02')];
same(await entries(), moved, 'histórico em volumes');
same((await units()).map((row) => row.unit), ['volumes', 'volumes'], 'corpo dos relatórios em volumes');
same(await counter(), { 'Capas Fechadas/volumes': 19, 'Embalagem/pieces': 22 }, 'contador em tempo real acompanha');
same(await goals(), [
  { date: '2001-01-01', cell: 'ATR', unit: 'covers', name: 'x' },
  { date: '2001-01-01', cell: 'Capas Fechadas', unit: 'pieces', name: 'x' },
  { date: '2001-01-01', cell: 'Capas Fechadas', unit: 'volumes', name: 'Volumes fechados' },
  { date: '2001-01-02', cell: 'Capas Fechadas', unit: 'covers', name: 'x' },
  { date: '2001-01-02', cell: 'Capas Fechadas', unit: 'volumes', name: 'x' }], 'só a meta em capas de Capas Fechadas, sem conflito, muda');
await db.exec(move); same(await entries(), moved, 'repetir não muda os apontamentos');
same((await rows(`SELECT count(*)::int n FROM system_audit_logs`))[0].n, 1, 'repetir não registra de novo');

// O site antigo ainda manda capas: o banco grava volumes. Regravar corrige a mesma linha.
await report('2001-01-03', '6'); await report('2001-01-03', '7', 1);
same((await entries()).slice(-2), [volumes('2001-01-03', 7), pack('2001-01-03')], 'relatório novo em volumes, sem duplicar');
same((await rows(`SELECT gamification_quantity_v1(p) q FROM production_entries p WHERE date='2001-01-03' ORDER BY cell`)).map((row) => row.q), [{ unit: 'volumes', quantity: 7 }, { unit: 'pieces', quantity: 11 }], 'gamificação');
await db.query(`INSERT INTO production_entries(date,shift,cell,metric_unit,produced) VALUES('2001-01-04','1º Turno','Capas Fechadas','volumes',3),('2001-01-04','1º Turno','Capas Fechadas',NULL,1)`);
same((await rows(`SELECT metric_unit unit,realized_quantity::float realized FROM production_entries WHERE date='2001-01-04' ORDER BY 1`)), [{ unit: 'pieces', realized: 1 }, { unit: 'volumes', realized: 3 }], 'peça coletada em Capas Fechadas continua peça');
await db.exec(`DELETE FROM production_entries WHERE date='2001-01-04'`);

// Volta: em uso, a primeira se recusa; desfeita a segunda e tirado o que sobrou, as funções voltam iguais.
await assert.rejects(db.exec(acceptBack), /GOAL_UNIT_VOLUMES_IN_USE/); checks++; await db.exec('ROLLBACK');
await db.exec(moveBack);
same(await entries(), [covers('2001-01-01', 15), pack('2001-01-01'), covers('2001-01-02', 4), pack('2001-01-02'), covers('2001-01-03', 7), pack('2001-01-03')], 'volta: tudo em capas');
same((await units()).map((row) => row.unit), ['covers', 'covers', 'covers'], 'volta: corpo em capas');
same((await goals()).filter((row) => row.date === '2001-01-01'), originalGoals.map((row) => row), 'volta: meta com o nome que tinha');
same((await rows(`SELECT metric_unit unit FROM production_daily_goals WHERE date='2001-01-02' ORDER BY 1`)).map((row) => row.unit), ['covers', 'volumes'], 'volta: meta escolhida em volumes não é tocada');
await db.exec(moveBack); same((await rows(`SELECT count(*)::int n FROM system_audit_logs`))[0].n, 2, 'repetir a volta não faz nada');
await db.exec(`DELETE FROM production_daily_goals WHERE metric_unit='volumes';DELETE FROM production_machine_goals WHERE metric_unit='volumes';`);
await db.exec(acceptBack); same(await functions(), before, 'volta: funções idênticas às originais');
await assert.rejects(goal('2001-01-05', 'volumes'), /metric_unit_check/); checks++;
await db.exec(accept); await db.exec(move); same((await entries())[0], volumes('2001-01-01', 15), 'depois da volta, aplica de novo');
console.log(JSON.stringify({ suite: 'goal-unit-volumes', checks }));
await db.close();
