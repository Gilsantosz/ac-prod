// Exclusão de máquina (20261224050000): metas saem junto, histórico nunca perde o vínculo.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const name = '20261224050000_machine_delete_guard_v1.sql';
const migration = await read('../../supabase/migrations/' + name);
const rollback = await read('../../supabase/rollbacks/' + name);
const db = new PGlite();
let checks = 0;
const eq = (a, b, note) => { assert.deepEqual(a, b, note); checks++; };
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0] || { v: null })[0];
const id = n => `a0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const failure = async sql => { try { await db.query(sql); } catch (error) { return error; } return null; };

// Mesmas regras de exclusão que as tabelas têm em produção.
const links = [
  ['production_collection_events', 'machine_id', 'SET NULL', 'production'],
  ['production_stage_readings', 'machine_id', 'SET NULL', 'production'],
  ['production_entries', 'machine_id', 'SET NULL', 'production'],
  ['coletas_producao', 'machine_id', 'SET NULL', 'production'],
  ['occurrences', 'machine_id', 'SET NULL', 'occurrences'],
  ['operator_machine_assignments', 'machine_id', 'RESTRICT', 'operators'],
  ['operators', 'primary_machine_id', 'SET NULL', 'operators'],
  ['collection_work_teams', 'machine_id', 'NO ACTION', 'teams'],
  ['hr_allocations', 'machine_id', 'NO ACTION', 'people'],
  ['hr_capacity_models', 'machine_id', 'NO ACTION', 'people'],
];
await db.exec(`
CREATE ROLE authenticated; CREATE SCHEMA private;
CREATE TABLE public.production_machines(id uuid PRIMARY KEY, name text);
ALTER TABLE public.production_machines ENABLE ROW LEVEL SECURITY;
CREATE POLICY all_rows ON public.production_machines TO authenticated USING (true);
GRANT SELECT, DELETE ON public.production_machines TO authenticated;
CREATE TABLE public.production_machine_goals(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), target numeric,
 machine_id uuid NOT NULL REFERENCES public.production_machines(id));
ALTER TABLE public.production_machine_goals ENABLE ROW LEVEL SECURITY;
${links.map(([table, column, rule]) => `CREATE TABLE public.${table}(id serial PRIMARY KEY, ${column} uuid REFERENCES public.production_machines(id) ON DELETE ${rule});`).join('\n')}
INSERT INTO public.production_machines VALUES ('${id(1)}','Teste'),('${id(2)}','Projepack'),('${id(3)}','Vazia');
INSERT INTO public.production_machine_goals(machine_id,target) VALUES ('${id(1)}',12000),('${id(1)}',10950),('${id(1)}',9000),('${id(2)}',500);
`);

eq((await failure(`DELETE FROM public.production_machines WHERE id='${id(1)}'`))?.constraint, 'production_machine_goals_machine_id_fkey', 'reproduz o erro da tela antes da correção');
await db.exec(migration); await db.exec(migration); // idempotente

await db.exec('SET ROLE authenticated');
eq((await db.query(`DELETE FROM public.production_machines WHERE id='${id(1)}' RETURNING id`)).rows.length, 1, 'máquina só com metas é excluída por quem usa a tela');
await db.exec('RESET ROLE');
eq(await value(`SELECT count(*)::int FROM public.production_machine_goals WHERE machine_id='${id(1)}'`), 0, 'metas saem junto');
eq(await value('SELECT count(*)::int FROM public.production_machine_goals'), 1, 'metas das outras máquinas ficam');
eq(await failure(`DELETE FROM public.production_machines WHERE id='${id(3)}'`), null, 'máquina sem nada é excluída');

for (const [table, column, , reason] of links) {
  await db.query(`INSERT INTO public.${table}(${column}) VALUES('${id(2)}')`);
  await db.exec('SET ROLE authenticated');
  const error = await failure(`DELETE FROM public.production_machines WHERE id='${id(2)}'`);
  await db.exec('RESET ROLE');
  eq([error?.code, error?.hint, JSON.parse(error?.detail || 'null')], ['23503', 'MACHINE_IN_USE', [reason]], `${table} impede a exclusão com o motivo`);
  eq(await value(`SELECT ${column} FROM public.${table}`), id(2), `${table} mantém o vínculo`);
  await db.exec(`DELETE FROM public.${table}`);
}
await db.query(`INSERT INTO public.production_entries(machine_id) VALUES('${id(2)}')`);
await db.query(`INSERT INTO public.operator_machine_assignments(machine_id) VALUES('${id(2)}')`);
eq(JSON.parse((await failure(`DELETE FROM public.production_machines WHERE id='${id(2)}'`)).detail), ['production', 'operators'], 'todos os motivos aparecem');
eq(await value('SELECT count(*)::int FROM public.production_machine_goals'), 1, 'recusa não apaga metas');

await db.exec(rollback); await db.exec(rollback);
await db.exec('DELETE FROM public.production_entries; DELETE FROM public.operator_machine_assignments');
eq((await failure(`DELETE FROM public.production_machines WHERE id='${id(2)}'`))?.constraint, 'production_machine_goals_machine_id_fkey', 'rollback restaura a regra anterior');
await db.exec(migration);
eq(await failure(`DELETE FROM public.production_machines WHERE id='${id(2)}'`), null, 'reaplicação após rollback');
await db.close();
console.log(`machine-delete-guard: ${checks} verificações OK`);
