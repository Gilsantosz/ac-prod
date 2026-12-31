// Banco local embutido: sem rede, sem credencial e sem dado real. Prova que o relatório salvo continua
// corrigível depois que a máquina sai do cadastro, que linha nova segue conferida, e que as máquinas
// digitadas à mão aparecem para registro só no próprio setor. Repete e desfaz a migração.
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

const db = new PGlite();
const name = '20261230132000_manual_report_machine_registry_v1.sql';
const read = (dir) => fs.readFile(new URL(`../../supabase/${dir}/${name}`, import.meta.url), 'utf8');
const up = await read('migrations'), down = await read('rollbacks');
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks++; };
const value = async (sql, params) => Object.values((await db.query(sql, params)).rows[0])[0];
const denied = async (run, pattern, message) => { await assert.rejects(run, pattern, message); checks++; };

const A = '00000000-0000-4000-8000-00000000000a', B = '00000000-0000-4000-8000-00000000000b';
const FURACAO = 'c0000000-0000-4000-8000-000000000001', BORDO = 'c0000000-0000-4000-8000-000000000002', CORTE_B = 'c0000000-0000-4000-8000-000000000003';
const ATIVA = 'b0000000-0000-4000-8000-000000000001', DESATIVADA = 'b0000000-0000-4000-8000-000000000002';

// O trecho conferido pela migração é o mesmo da função de produção; o resto da função fica no mínimo.
const guard = up.match(/\$old\$([\s\S]*?)\$old\$/)[1];
await db.exec(`CREATE ROLE anon;CREATE ROLE authenticated;CREATE ROLE service_role;CREATE SCHEMA private;
CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.sector',true),'')::uuid$$;
CREATE FUNCTION private.sector_can_read(s uuid) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT coalesce(current_setting('test.denied',true),'')<>'yes'$$;
CREATE FUNCTION public.profile_can_access_cell(n text) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE TABLE public.cells(id uuid PRIMARY KEY,name text,active boolean DEFAULT true);
CREATE TABLE public.sector_cells(sector_id uuid,cell_id uuid);
CREATE TABLE public.production_machines(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),name text,cell_name text,active boolean DEFAULT true);
CREATE FUNCTION private.ws_matches(t text,r jsonb) RETURNS boolean LANGUAGE sql STABLE AS $$SELECT EXISTS(SELECT 1 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id
  WHERE sc.sector_id=private.ws_requested_sector() AND lower(btrim(c.name))=lower(btrim(r->>'cell_name')))$$;
CREATE TABLE private.manual_daily_reports(sector_id uuid,productive_date date,body jsonb,PRIMARY KEY(sector_id,productive_date));
INSERT INTO public.cells(id,name) VALUES('${FURACAO}','Furação '),('${BORDO}','Bordo'),('${CORTE_B}','Corte ‹CS›');
INSERT INTO public.sector_cells VALUES('${A}','${FURACAO}'),('${A}','${BORDO}'),('${B}','${CORTE_B}');
INSERT INTO public.production_machines(id,name,cell_name) VALUES('${ATIVA}','Furadeira 1','Furação'),('${DESATIVADA}','Furadeira 2','Furação');
CREATE FUNCTION private.manual_daily_report(p_date date,p_body jsonb,p_expected_revision integer,p_request_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog' AS $fn$
#variable_conflict use_variable
DECLARE rep private.manual_daily_reports; line jsonb; row_key text; cell_id uuid; cell_name text; machine_id uuid;
BEGIN
  SELECT * INTO rep FROM private.manual_daily_reports r WHERE r.sector_id=private.ws_requested_sector() AND r.productive_date=p_date;
  FOR line IN SELECT * FROM jsonb_array_elements(p_body->'rows') LOOP
   row_key:=line->>'key'; cell_id:=nullif(line->>'cell_id','')::uuid; machine_id:=nullif(line->>'machine_id','')::uuid;
   SELECT c.name INTO cell_name FROM public.cells c WHERE c.id=cell_id;
${guard}
  END LOOP;
  INSERT INTO private.manual_daily_reports VALUES(private.ws_requested_sector(),p_date,p_body)
    ON CONFLICT(sector_id,productive_date) DO UPDATE SET body=excluded.body;
  RETURN jsonb_build_object('saved',true);
END $fn$;
SET test.sector='${A}';`);

const save = async (rows, date = '2026-11-02') => value('SELECT private.manual_daily_report($1::date,$2::jsonb,0,gen_random_uuid())', [date, JSON.stringify({ rows })]);
const today = await value("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text"), old = await value("SELECT ((now() AT TIME ZONE 'America/Sao_Paulo')::date-121)::text");
const linked = (quantity, extra = {}) => ({ key: 'custom-1', kind: 'production', label: 'Furadeira 2', cell_id: FURACAO, machine_id: DESATIVADA, quantity, ...extra });
const typed = (key, label, cell = FURACAO, extra = {}) => ({ key: 'custom-' + key, kind: 'production', label, cell_id: cell, machine_id: '', unit: 'pecas', ...extra });
const definition = () => value("SELECT pg_get_functiondef('private.manual_daily_report(date,jsonb,integer,uuid)'::regprocedure)");
const original = await definition();

same(await save([linked(12)]), { saved: true }, 'a linha entra enquanto a máquina está ativa');
await db.query('UPDATE public.production_machines SET active=false WHERE id=$1', [DESATIVADA]);
await denied(save([linked(18)]), /MANUAL_REPORT_OUTSIDE_SECTOR/, 'antes: máquina desativada trancava o relatório inteiro');

await db.exec(up); const patched = await definition(); await db.exec(up);
same(await definition(), patched, 'repetir a migração não muda nada');

same(await save([linked(18)]), { saved: true }, 'a quantidade do relatório salvo pode ser corrigida');
await denied(save([linked(18), linked(3, { key: 'custom-2' })]), /MANUAL_REPORT_OUTSIDE_SECTOR/, 'linha nova com máquina desativada continua recusada');
await denied(save([linked(18, { cell_id: BORDO })]), /MANUAL_REPORT_OUTSIDE_SECTOR/, 'trocar a célula da linha volta a ser conferido');
await denied(save([linked(18)], '2026-11-03'), /MANUAL_REPORT_OUTSIDE_SECTOR/, 'outra data não herda a liberação');
same(await save([linked(18), { ...linked(5), key: 'custom-3', machine_id: ATIVA }]), { saved: true }, 'máquina ativa segue aceita');

await db.query('INSERT INTO private.manual_daily_reports VALUES($1,$2,$3)', [A, today, JSON.stringify({ rows: [
  typed('a', 'Furadeira  QA 9'), typed('b', 'furadeira qa 9'), typed('c', 'Furadeira 1'), typed('d', 'Furadeira 2'), typed('e', 'Furação'),
  typed('f', 'Bordo'), typed('g', 'Coladeira nova', BORDO, { unit: 'metros' }), typed('h', 'Refilo', BORDO, { kind: 'packaging' }),
  { ...typed('i', 'Linha fixa'), key: 'c_homag1' }] })]);
await db.query('INSERT INTO private.manual_daily_reports VALUES($1,$2,$3)', [A, old, JSON.stringify({ rows: [typed('z', 'Máquina antiga')] })]);
const pending = () => value('SELECT public.list_manual_report_typed_machines_v1()');
const list = await pending();
same(list.map((item) => [item.cell_name, item.name.toLowerCase(), item.unit]), [['Bordo', 'coladeira nova', 'metros'], ['Furação ', 'bordo', 'pecas'], ['Furação ', 'furadeira qa 9', 'pecas']],
  'só entram as digitadas que faltam no cadastro: sem repetir, sem as já cadastradas (ativas ou não), sem o total da célula, sem linhas fixas e sem relatório velho');
await db.query("INSERT INTO public.production_machines(name,cell_name) VALUES('FURADEIRA QA 9','Furação')");
same((await pending()).map((item) => item.name), ['Coladeira nova', 'Bordo'], 'depois de registrada ela sai da lista');
await db.exec(`SET test.sector='${B}'`);
same(await pending(), [], 'o outro setor não vê as máquinas digitadas no primeiro');
await db.exec("SET test.denied='yes'"); await denied(pending(), /MANUAL_REPORT_ACCESS_DENIED/, 'sem acesso ao setor, nada é lido'); await db.exec("SET test.denied=''");
await db.exec("SET test.sector=''"); await denied(pending(), /MANUAL_REPORT_ACCESS_DENIED/, 'sem setor escolhido, nada é lido');
same(await value("SELECT has_function_privilege('anon','public.list_manual_report_typed_machines_v1()','EXECUTE') OR has_function_privilege('anon','private.manual_report_typed_machines()','EXECUTE')"), false, 'visitante sem login não executa');

const reports = await value('SELECT count(*)::int FROM private.manual_daily_reports');
await db.exec(down); await db.exec(down);
same(await definition(), original, 'a volta devolve a função original');
same(await value("SELECT to_regprocedure('public.list_manual_report_typed_machines_v1()') IS NULL AND to_regprocedure('private.manual_report_typed_machines()') IS NULL"), true, 'a volta retira as leituras novas');
same(await value('SELECT count(*)::int FROM private.manual_daily_reports'), reports, 'a volta não apaga relatório');
await db.close();
console.log(`manual-report-machine-registry: ${checks} conferências`);
