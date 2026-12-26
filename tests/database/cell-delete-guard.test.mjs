// Exclusão de célula (20261226130000): a criada por engano sai; a que está em uso é recusada com o motivo.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const name = '20261226130000_cell_delete_guard_v1.sql';
const migration = await read('../../supabase/migrations/' + name);
const rollback = await read('../../supabase/rollbacks/' + name);
const db = new PGlite();
let checks = 0;
const eq = (a, b, note) => { assert.deepEqual(a, b, note); checks++; };
const count = async table => Object.values((await db.query(`SELECT count(*)::int FROM public.${table}`)).rows[0])[0];
const id = n => `b0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const failure = async sql => { try { await db.query(sql); } catch (error) { return error; } return null; };

const byId = [['production_collection_events', 'cell_id', 'SET NULL', 'production'], ['coletas_producao', 'cell_id', 'SET NULL', 'production'],
  ['occurrences', 'cell_id', 'SET NULL', 'occurrences'], ['quality_nonconformities', 'cell_id', 'SET NULL', 'occurrences'],
  ['operator_cell_assignments', 'cell_id', 'RESTRICT', 'operators'], ['operators', 'primary_cell_id', 'SET NULL', 'operators'],
  ['collection_work_teams', 'cell_id', 'NO ACTION', 'teams'], ['hr_allocations', 'cell_id', 'NO ACTION', 'people'], ['hr_capacity_models', 'cell_id', 'NO ACTION', 'people'],
  ['hr_schedules', 'cell_id', 'NO ACTION', 'people'], ['hr_absences', 'cell_id', 'NO ACTION', 'people']];
const byName = [['production_machines', 'machines', ' solda '], ['production_stage_readings', 'production', 'SOLDA'], ['manual_production_records', 'production', 'Solda'], ['production_routes', 'routes', 'solda']];
await db.exec(`
CREATE ROLE authenticated; CREATE SCHEMA private;
CREATE TABLE public.cells(id uuid PRIMARY KEY, name text);
CREATE TABLE public.sector_cells(sector_id uuid, cell_id uuid REFERENCES public.cells(id) ON DELETE RESTRICT);
CREATE TABLE public.production_daily_goals(id serial PRIMARY KEY, cell_name text, target numeric);
${byId.map(([table, column, rule]) => `CREATE TABLE public.${table}(id serial PRIMARY KEY, ${column} uuid REFERENCES public.cells(id) ON DELETE ${rule});`).join('\n')}
${byName.map(([table]) => `CREATE TABLE public.${table}(id serial PRIMARY KEY, cell_name text);`).join('\n')}
GRANT SELECT, DELETE ON public.cells TO authenticated;
INSERT INTO public.cells VALUES ('${id(1)}','Criada por engano'),('${id(2)}','Solda'),('${id(3)}','Dois setores');
INSERT INTO public.sector_cells VALUES ('${id(9)}','${id(1)}'),('${id(9)}','${id(2)}'),('${id(9)}','${id(3)}'),('${id(8)}','${id(3)}');
INSERT INTO public.production_daily_goals(cell_name,target) VALUES ('Criada por engano',10),('Solda',20);
`);
eq((await failure(`DELETE FROM public.cells WHERE id='${id(1)}'`))?.constraint, 'sector_cells_cell_id_fkey', 'reproduz o erro da tela antes da correção');
await db.exec(migration); await db.exec(migration); // idempotente

await db.exec('SET ROLE authenticated');
eq((await db.query(`DELETE FROM public.cells WHERE id='${id(1)}' RETURNING id`)).rows.length, 1, 'célula criada por engano é excluída por quem usa a tela');
await db.exec('RESET ROLE');
eq([await count('sector_cells'), await count('production_daily_goals')], [3, 1], 'só o vínculo e as metas dela saem junto');

const refuse = async (reason, note) => {
  await db.exec('SET ROLE authenticated');
  const error = await failure(`DELETE FROM public.cells WHERE id='${id(2)}'`);
  await db.exec('RESET ROLE');
  eq([error?.code, error?.hint, JSON.parse(error?.detail || 'null')], ['23503', 'CELL_IN_USE', reason], note);
};
for (const [table, column, , reason] of byId) { await db.query(`INSERT INTO public.${table}(${column}) VALUES('${id(2)}')`); await refuse([reason], `${table} impede a exclusão`); eq(await count(table), 1, `${table} mantém o registro`); await db.exec(`DELETE FROM public.${table}`); }
for (const [table, reason, spelling] of byName) { await db.query(`INSERT INTO public.${table}(cell_name) VALUES('${spelling}')`); await refuse([reason], `${table} impede a exclusão pelo nome`); await db.exec(`DELETE FROM public.${table}`); }
eq(JSON.parse((await failure(`DELETE FROM public.cells WHERE id='${id(3)}'`)).detail), ['sectors'], 'célula de dois setores não some do outro');
eq(await count('production_daily_goals'), 1, 'recusa não apaga metas');

await db.exec(rollback); await db.exec(rollback);
eq((await failure(`DELETE FROM public.cells WHERE id='${id(2)}'`))?.constraint, 'sector_cells_cell_id_fkey', 'rollback restaura a regra anterior');
await db.exec(migration);
eq(await failure(`DELETE FROM public.cells WHERE id='${id(2)}'`), null, 'reaplicação após rollback');
await db.close();
console.log(`cell-delete-guard: ${checks} verificações OK`);
