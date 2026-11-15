// Relatório manual (20261115040000): máquina selecionável quando a célula difere só
// em espaços/maiúsculas ("Furação " × "Furação"). Usa uma função com os mesmos dois
// trechos da função de produção (conferidos: 1 ocorrência cada) para provar a troca,
// a idempotência, o comportamento e o rollback exato.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const name = '20261115040000_manual_report_machine_cell_match_v1.sql';
const migration = await read('../../supabase/migrations/' + name);
const rollback = await read('../../supabase/rollbacks/' + name);
const db = new PGlite();
let checks = 0;
const eq = (a, b, note) => { assert.deepEqual(a, b, note); checks++; };
const value = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];

await db.exec(`
CREATE SCHEMA private;
CREATE TABLE private.function_definition_backups_v1(name text NOT NULL, migration text NOT NULL, definition text NOT NULL, saved_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(name, migration));
CREATE TABLE public.cells(id uuid PRIMARY KEY, name text, active boolean);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY, name text, cell_name text, active boolean);
INSERT INTO public.cells VALUES ('c0000000-0000-4000-8000-000000000001','Furação ',true);
INSERT INTO public.production_machines VALUES ('b0000000-0000-4000-8000-000000000001','Nanshing','Furação',true),
 ('b0000000-0000-4000-8000-000000000002','Outra','Corte',true);
CREATE FUNCTION private.manual_daily_report(p_date date,p_body jsonb,p_expected_revision integer,p_request_id uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog as $$
#variable_conflict use_variable
declare cell_name text; machine_id uuid; machines jsonb;
begin
 if p_body is not null then
  select c.name into cell_name from public.cells c where c.id=(p_body->>'cell_id')::uuid;
  machine_id:=(p_body->>'machine_id')::uuid;
  if machine_id is not null and not exists(select 1 from public.production_machines m where m.id=machine_id and m.active and m.cell_name=cell_name) then raise exception 'MANUAL_REPORT_OUTSIDE_SECTOR' using errcode='42501'; end if;
  return '{"saved":true}';
 end if;
 select coalesce(jsonb_agg(m.name order by m.name),'[]') into machines from public.production_machines m where m.active and exists(select 1 from public.cells c where c.active and c.name=m.cell_name);
 return jsonb_build_object('machines',machines);
end $$;
`);
const fn = "'private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure";
const def = () => value(`SELECT pg_get_functiondef(${fn})`);
const list = async () => (await value("SELECT private.manual_daily_report('2026-11-14',NULL,NULL,NULL)")).machines;
const save = () => db.query(`SELECT private.manual_daily_report('2026-11-14','{"cell_id":"c0000000-0000-4000-8000-000000000001","machine_id":"b0000000-0000-4000-8000-000000000001"}',0,gen_random_uuid())`);
const original = await def();

eq(await list(), [], 'antes: máquina da célula "Furação " não aparece');
await assert.rejects(save(), /MANUAL_REPORT_OUTSIDE_SECTOR/); checks++;

await db.exec(migration);
const patched = await def();
await db.exec(migration);
eq(await def(), patched, 'migração idempotente');
eq(await list(), ['Nanshing'], 'depois: máquina aparece para seleção');
eq((await save()).rows[0].manual_daily_report, { saved: true }, 'depois: linha com a máquina é gravada');
eq(await value("SELECT count(*)::int FROM private.function_definition_backups_v1 WHERE migration='20261115040000' AND definition=$1", [original]), 1, 'definição anterior salva');
await db.query("UPDATE public.production_machines SET active=false WHERE name='Nanshing'");
eq(await list(), [], 'máquina inativa continua fora');

await db.exec(rollback); await db.exec(rollback);
eq(await def(), original, 'rollback restaura a definição exata');
await db.exec(migration);
eq(await def(), patched, 'reaplicação após rollback');
console.log(JSON.stringify({ checks, migration: name }));
await db.close();
