// Metas por máquina (20261115030000): célula vem da máquina, uma revisão por
// data/turno/máquina/unidade, visibilidade pelo setor da máquina e escrita só
// com permissão de gerenciar metas. Rollback remove a tabela.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const name = '20261115030000_production_machine_goals_v1.sql';
const migration = await read('../../supabase/migrations/' + name);
const rollback = await read('../../supabase/rollbacks/' + name);
const db = new PGlite();
let checks = 0;
const eq = (a, b, note) => { assert.deepEqual(a, b, note); checks++; };
const rejects = async (sql, pattern, note) => { await assert.rejects(db.query(sql), pattern, note); checks++; };
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] || { v: null })[0];
const visible = 'a0000000-0000-4000-8000-000000000001', hidden = 'a0000000-0000-4000-8000-000000000002', noCell = 'a0000000-0000-4000-8000-000000000003';

await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE SCHEMA private;
CREATE FUNCTION public.can_manage_production_goals() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(nullif(current_setting('test.manage',true),''),'true')::boolean$$;
CREATE FUNCTION public.current_profile_page_action_not_denied(text,text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION private.sector_access_is_enforced() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$;
CREATE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT unnest(ARRAY['bordo','corte'])$$;
GRANT USAGE ON SCHEMA private TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA private TO authenticated;
CREATE TABLE public.production_machines(id uuid PRIMARY KEY, name text, cell_name text, sector text);
ALTER TABLE public.production_machines ENABLE ROW LEVEL SECURITY;
CREATE POLICY selected_sector ON public.production_machines FOR SELECT TO authenticated USING (sector='A');
GRANT SELECT ON public.production_machines TO authenticated;
INSERT INTO public.production_machines VALUES
 ('${visible}','Homag','  Bordo ','A'), ('${hidden}','Biesse','Corte','B'), ('${noCell}','Sem célula','','A');
`);
await db.exec(migration);
await db.exec(migration); // idempotente

await db.exec('SET ROLE authenticated');
await db.query(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target,capacity)
 VALUES('2026-11-13','1º Turno','${visible}','Outra célula','meters',1200,1500)`);
eq(await value('SELECT cell_name FROM public.production_machine_goals'), 'Bordo', 'célula da meta vem da máquina, normalizada');
await rejects(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','1º Turno','${visible}','Bordo','meters',900)`, /production_machine_goals_revision_key/, 'uma revisão por data/turno/máquina/unidade');
await db.query(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','1º Turno','${visible}','Bordo','meters',900)
 ON CONFLICT (date,shift,machine_id,metric_unit) DO UPDATE SET target=excluded.target`);
eq(Number(await value('SELECT target FROM public.production_machine_goals')), 900, 'upsert pela chave da revisão');
await rejects(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','1º Turno','${hidden}','Corte','sheets',50)`, /row-level security/, 'máquina de outro setor não recebe meta');
await rejects(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','1º Turno','${noCell}','x','pieces',10)`, /MACHINE_GOAL_MACHINE_WITHOUT_CELL/, 'máquina sem célula é recusada');
await rejects(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','4º Turno','${visible}','Bordo','meters',1)`, /check constraint/, 'turno inválido é recusado');
await db.exec('RESET ROLE');
await db.query(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target)
 VALUES('2026-11-13','2º Turno','${hidden}','Corte','sheets',50)`);
await db.exec('SET ROLE authenticated');
eq(Number(await value('SELECT count(*) FROM public.production_machine_goals')), 1, 'meta de máquina de outro setor não é lida');
await db.query("SELECT set_config('test.manage','false',false)");
// Sem permissão, a política filtra a atualização (nenhuma linha muda).
eq((await db.query('UPDATE public.production_machine_goals SET target=1 RETURNING id')).rows.length, 0, 'sem permissão de gerenciar metas não altera');
await db.exec('RESET ROLE');
eq(Number(await value("SELECT target FROM public.production_machine_goals WHERE shift='1º Turno'")), 900, 'meta preservada');
eq(await value("SELECT has_table_privilege('anon','public.production_machine_goals','SELECT')"), false, 'anon sem acesso');

await db.query(`UPDATE public.production_machines SET cell_name='Borda  Nova' WHERE id='${visible}'`);
eq(await value(`SELECT cell_name FROM public.production_machine_goals WHERE machine_id='${visible}'`), 'Borda Nova', 'meta acompanha a célula da máquina');
await db.exec(rollback); await db.exec(rollback);
eq(await value("SELECT to_regclass('public.production_machine_goals') IS NULL"), true, 'rollback remove a tabela');
await db.exec(migration);
eq(await value("SELECT to_regclass('public.production_machine_goals') IS NOT NULL"), true, 'reaplicação após rollback');
// Capacidade nominal (20261117162352): opcional, > 0 e não menor que a real.
const nominal = await read('../../supabase/migrations/20261117162352_machine_goal_nominal_capacity.sql');
const nominalRollback = await read('../../supabase/rollbacks/20261117162352_machine_goal_nominal_capacity.sql');
await db.exec(nominal); await db.exec(nominal);
await db.query(`INSERT INTO public.production_machine_goals(date,shift,machine_id,cell_name,metric_unit,target,capacity,nominal_capacity)
 VALUES('2026-11-17','1º Turno','${visible}','Bordo','meters',900,1000,1200)`);
eq(Number(await value("SELECT nominal_capacity FROM public.production_machine_goals WHERE date='2026-11-17'")), 1200, 'capacidade nominal gravada');
await rejects(`UPDATE public.production_machine_goals SET capacity=1300 WHERE date='2026-11-17'`, /real_within_nominal/, 'real acima da nominal recusada');
await rejects(`UPDATE public.production_machine_goals SET nominal_capacity=0 WHERE date='2026-11-17'`, /nominal_capacity_check/, 'nominal zero recusada');
await db.exec(nominalRollback); await db.exec(nominalRollback);
eq(await value("SELECT count(*)::int FROM information_schema.columns WHERE table_name='production_machine_goals' AND column_name='nominal_capacity'"), 0, 'rollback remove só a coluna nominal');
eq(Number(await value("SELECT capacity FROM public.production_machine_goals WHERE date='2026-11-17'")), 1000, 'capacidade real preservada no rollback');
// Modo da meta da célula (20261117162355).
await db.exec('CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), name text)');
await db.query("INSERT INTO public.cells(name) VALUES('Bordo')");
const mode = await read('../../supabase/migrations/20261117162355_cell_goal_mode.sql');
const modeRollback = await read('../../supabase/rollbacks/20261117162355_cell_goal_mode.sql');
await db.exec(mode); await db.exec(mode);
eq(await value("SELECT goal_mode FROM public.cells"), 'cell', 'células existentes continuam com meta própria');
await db.query("UPDATE public.cells SET goal_mode='machines'");
await rejects("UPDATE public.cells SET goal_mode='outro'", /cells_goal_mode_check/, 'modo desconhecido recusado');
await db.exec(modeRollback); await db.exec(modeRollback);
eq(await value("SELECT count(*)::int FROM information_schema.columns WHERE table_name='cells' AND column_name='goal_mode'"), 0, 'rollback remove o modo');
console.log(JSON.stringify({ checks, migration: name }));
await db.close();
