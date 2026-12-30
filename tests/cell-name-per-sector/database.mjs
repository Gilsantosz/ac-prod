// Banco local embutido: sem rede, sem credencial e sem dado real. Aplica a migração que aceita o mesmo nome
// de célula em setores separados, prova que o primeiro setor não muda, repete e desfaz.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const read = (file) => fs.readFile(new URL('../../' + file, import.meta.url), 'utf8');
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const value = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
const denied = async (run, pattern, message) => { await assert.rejects(run, pattern, message); checks++; };

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
const FUNCTIONS = ['public.canonical_production_stage_name(text)', 'public.canonical_stage_label(text)', 'private.consultation_step_v2(text)', 'public.normalize_replacement_step_code(text)',
  'public.normalize_route_step_code(text)', 'public.piece_requires_step(uuid,text)', 'public.replacement_cell_matches_step(text,text)', 'public.resolve_collection_step_code(uuid,text)',
  'public.resolve_production_stage_for_cell(uuid,text)', 'private.report_person_cell_key(text)', 'private.manual_report_supervisor_defaults(uuid,date)', 'private.registered_absence_projection_v1(uuid,date,boolean)'];
const up = await read('supabase/migrations/20261230130000_same_cell_name_per_sector_v1.sql');
const down = await read('supabase/rollbacks/20261230130000_same_cell_name_per_sector_v1.sql');

await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA private;CREATE SCHEMA sector_workspace;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
CREATE FUNCTION private.production_machine_key_v1(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower(regexp_replace(btrim(value),'\\s+',' ','g'))$$;
CREATE FUNCTION private.report_person_text_key(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT regexp_replace(lower(translate(coalesce(value,''),'ãçá','aca')),'[^a-z0-9]','','g')$$;
CREATE FUNCTION private.consultation_fold_v2(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT lower(translate(coalesce(value,''),'ãçáÃÇÁ','acaaca'))$$;
CREATE FUNCTION public.normalize_production_name(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$SELECT regexp_replace(lower(translate(coalesce(value,''),'ãçáÃÇÁ','acaaca')),'[^a-z0-9]','','g')$$;
CREATE TABLE public.sectors(id uuid PRIMARY KEY,name text NOT NULL);
CREATE FUNCTION private.registered_absence_projection_v1(uuid,date,boolean) RETURNS jsonb LANGUAGE plpgsql AS $$ BEGIN
 RETURN (SELECT to_jsonb(cc.name) FROM (VALUES(NULL::uuid,'embalagem')) v(cell_ref,cell_label) JOIN public.cells cc ON (cc.id=v.cell_ref OR v.cell_ref IS NULL AND lower(cc.name)=lower(v.cell_label))
  JOIN public.sector_cells sector_cell ON sector_cell.cell_id=cc.id AND sector_cell.sector_id=$1); END $$;
CREATE TABLE public.cells(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text NOT NULL,active boolean DEFAULT true);
CREATE UNIQUE INDEX cells_name_key ON public.cells(lower(btrim(name)));
CREATE TABLE public.sector_cells(sector_id uuid REFERENCES public.sectors(id),cell_id uuid REFERENCES public.cells(id) ON DELETE CASCADE,PRIMARY KEY(sector_id,cell_id));
CREATE FUNCTION private.ws_link_new_station() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF private.ws_requested_sector() IS NOT NULL THEN INSERT INTO public.sector_cells VALUES(private.ws_requested_sector(),NEW.id); END IF; RETURN NEW; END$$;
CREATE TRIGGER ws_link_new_station AFTER INSERT ON public.cells FOR EACH ROW EXECUTE FUNCTION private.ws_link_new_station();
CREATE TABLE public.production_machines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,cell_name text,active boolean DEFAULT true);
CREATE TABLE public.profiles(id uuid PRIMARY KEY,name text,role text,active boolean);
CREATE TABLE public.sector_profiles(sector_id uuid,profile_id uuid);
CREATE TABLE public.routing_steps(id uuid,code text,name text,cell_id uuid,sequence integer,sort_order integer,step_order integer,active boolean DEFAULT true,created_at timestamptz);
CREATE TABLE sector_workspace.lot_items(id uuid,requires_cut boolean,requires_edge boolean,requires_drill boolean,requires_cnc boolean,requires_joinery boolean,requires_separation boolean,requires_packaging boolean,route_steps text[]);
CREATE TABLE private.manual_daily_reports(sector_id uuid,productive_date date,body jsonb);
CREATE TABLE private.manual_daily_report_catalog(row_key text PRIMARY KEY,definition jsonb);
INSERT INTO private.manual_daily_report_catalog VALUES('c_homag1','{"key":"c_homag1","kind":"production","label":"Homag 1"}'),('s1','{"key":"s1","kind":"production","label":"Biesse 1"}');
INSERT INTO public.sectors VALUES('${A}','LSM'),('${B}','CS');
SET test.sector='${A}';
INSERT INTO public.cells(name) VALUES('Corte'),('Bordo'),('Embalagem');
INSERT INTO public.production_machines(name,cell_name) VALUES('Homag 1','Bordo'),('Biesse 1','Corte');`);
// As funções como estavam antes: é o próprio arquivo de reversão.
await db.exec(down.replace(/^DROP .*;$/gm, ''));
const hashes = () => value('SELECT jsonb_agg(md5(prosrc) ORDER BY oid) FROM pg_proc WHERE oid=ANY($1::text[]::regprocedure[]::oid[])', [FUNCTIONS]);
const original = await hashes();
const stages = async () => value(`SELECT jsonb_object_agg(n,jsonb_build_array(public.canonical_production_stage_name(n),public.canonical_stage_label(n),private.consultation_step_v2(n),public.normalize_replacement_step_code(n),
  public.normalize_route_step_code(n),public.resolve_collection_step_code(NULL,n),public.resolve_production_stage_for_cell(NULL,n),private.report_person_cell_key(n)))
  FROM unnest(ARRAY['Corte','Bordo','Borda','Furação','Usinagem CNC','Separação','Embalagem','Marcenaria','Expedição']) n`);
const firstSector = await stages();
const cellsBefore = await value('SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name) FROM public.cells c');

await db.exec(up); await db.exec(up);
same(await value('SELECT jsonb_agg(to_jsonb(c) ORDER BY c.name) FROM public.cells c'), cellsBefore, 'nenhuma célula existente muda');
same(await stages(), firstSector, 'as etapas do primeiro setor continuam as mesmas');
same(await value("SELECT has_function_privilege('authenticated','private.cell_sector_name_v1()','EXECUTE')"), false, 'gatilho não é chamável');
same(await value("SELECT has_table_privilege('authenticated','private.manual_daily_report_fixed_sectors','SELECT')"), false, 'lista de setores não é legível direto');

// O segundo setor cria as células com os mesmos nomes.
await db.exec(`SET test.sector='${B}'`);
const create = (name) => value('INSERT INTO public.cells(name) VALUES($1) RETURNING name', [name]);
const rename = (from, to) => value('UPDATE public.cells SET name=$2 WHERE name=$1 RETURNING name', [from, to]);
same(await create('Corte'), 'Corte ‹CS›', 'nome repetido em outro setor é aceito com a marca');
same(await create(' embalagem '), 'embalagem ‹CS›', 'espaço e maiúscula não escapam da comparação');
same(await create('Coladeira'), 'Coladeira', 'nome que só existe aqui fica como digitado');
same(await create('Pintura ‹LSM›'), 'Pintura', 'marca digitada pela pessoa é descartada');
await denied(() => create('CORTE'), /cells_sector_canonical_name_key/, 'mesmo nome no mesmo setor continua recusado');
await denied(() => create('Corte ‹CS›'), /cells_sector_canonical_name_key/, 'nem com a marca digitada');
same(await rename('Corte ‹CS›', 'Corte'), 'Corte ‹CS›', 'salvar sem mudar o nome não altera nada');
same(await rename('Pintura', 'Bordo'), 'Bordo ‹CS›', 'renomear para um nome do outro setor recebe a marca');
same(await rename('Bordo ‹CS›', 'Acabamento'), 'Acabamento', 'e a marca sai quando o nome volta a ser único');
await denied(() => rename('Acabamento', 'coladeira'), /cells_sector_canonical_name_key/, 'renomear para um nome do próprio setor é recusado');
await db.exec(`SET test.sector='${A}'`);
await denied(() => create('corte'), /cells_sector_canonical_name_key/, 'o primeiro setor também não repete o próprio nome');
same(await create('Coladeira'), 'Coladeira ‹LSM›', 'a regra vale nos dois sentidos');
await db.exec("DELETE FROM public.cells WHERE name='Coladeira ‹LSM›'; SET test.sector=''");
same(await create('Sem setor'), 'Sem setor', 'cadastro sem setor segue como antes');

// "Corte ‹CS›" é corte e "Coladeira" é bordo.
const step = (name) => value(`SELECT jsonb_build_array(public.canonical_production_stage_name($1),private.consultation_step_v2($1),public.normalize_route_step_code($1),public.resolve_collection_step_code(NULL,$1),private.report_person_cell_key($1))`, [name]);
same(await step('Corte ‹CS›'), await step('Corte'), 'a marca não muda a etapa');
same(await step('embalagem ‹CS›'), await step('Embalagem'), 'nem na embalagem');
same(await step('Coladeira'), await step('Bordo'), 'coladeira é a etapa de bordo');

// Pessoa que só tem a área escrita no cadastro cai na célula do próprio setor.
const absenceCell = (sector) => value("SELECT private.registered_absence_projection_v1($1,'2026-12-30',false)", [sector]);
same([await absenceCell(A), await absenceCell(B)], ['Embalagem', 'embalagem ‹CS›'], 'cada setor acha a própria embalagem');

// Relatório manual: a lista fixa é de quem tem aquelas máquinas.
const fixed = (sector) => value("SELECT private.manual_report_supervisor_defaults($1,'2026-12-30')->'fixed_rows'", [sector]);
same([await fixed(A), await fixed(B)], [true, false], 'só o primeiro setor usa a lista fixa');

await db.exec(down);
same(await hashes(), original, 'a reversão devolve cada função como era');
same(await value("SELECT to_regclass('private.manual_daily_report_fixed_sectors') IS NULL"), true, 'e remove a lista de setores');
same(await value("SELECT count(*)::int FROM public.cells WHERE name='Corte ‹CS›'"), 1, 'as células criadas permanecem');
await db.exec(up);
same([await fixed(A), await fixed(B)], [true, false], 'reaplicar funciona');
console.log(`cell-name-per-sector: ${checks} conferências`);
await db.close();
