import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { CONSULTATION_CATEGORY_CASES } from '../../src/lib/consultationCategoryCases.fixture.mjs';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');
const migration = await read('../../supabase/migrations/20261120011907_piece_construction_details_v1.sql');
const rollback = await read('../../supabase/rollbacks/20261120011907_piece_construction_details_v1.sql');
const parent = await read('../../supabase/migrations/20261030024837_leoflow_consultation_paging_v2.sql');
const before = await read('../../supabase/tests/fixtures/construction_features_before.sql');
const db = new PGlite();
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log('PASS', name); };
const setting = (key, value) => db.query('SELECT set_config($1,$2,false)', [key, value]);
const rows = (group = null, order = '147459', family = 'gallardo') => db.query(
  'SELECT * FROM public.get_piece_construction_rows_v1($1,$2,$3,$4)', [uid(10), order, family, group]);
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA private,auth TO authenticated;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $f$
      SELECT nullif(current_setting('test.actor',true),'')::uuid $f$;
    CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $f$
      SELECT current_setting('test.can_view',true)='true' $f$;
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE sql STABLE AS $f$
      SELECT nullif(current_setting('test.sector',true),'')::uuid $f$;
    CREATE FUNCTION private.sector_can_read(uuid) RETURNS boolean LANGUAGE sql STABLE AS $f$
      SELECT current_setting('test.sector_allowed',true)='true' $f$;
    CREATE FUNCTION private.ws_matches_in_sector(s uuid,t text,p jsonb) RETURNS boolean LANGUAGE sql STABLE AS $f$
      SELECT (p->>'sector_id')::uuid=s $f$;
    CREATE FUNCTION private.bump_consultation_revision_v2(text,uuid) RETURNS void LANGUAGE sql AS $f$ SELECT $f$;
    CREATE TABLE public.pcp_import_rows(batch_id uuid,barcode_normalized text,row_number int,raw_cells jsonb,sector_id uuid);
    CREATE TABLE public.production_pieces(id uuid,piece_name text,description text,route_steps text[],completed_steps text[],
      manual_joinery boolean,requires_joinery boolean,length numeric,width numeric,quantity numeric);
    CREATE TABLE private.consultation_piece_features_v2(piece_id uuid,categories text[]);
    CREATE TABLE private.consultation_source_features_v2(body jsonb,categories text[]);
    INSERT INTO public.production_pieces VALUES
      ('${uid(1)}','TRAVESSA MARANELLO BORDO 1','',ARRAY['cut','edge'],ARRAY['cut'],true,true,600,47,1),
      ('${uid(2)}','PTA MARANELO','',ARRAY['cut','joinery'],ARRAY['cut'],false,false,600,400,1);
    INSERT INTO private.consultation_piece_features_v2 SELECT id,ARRAY['maranello','joinery'] FROM public.production_pieces;
    INSERT INTO private.consultation_source_features_v2 SELECT to_jsonb(p),ARRAY['maranello','joinery'] FROM public.production_pieces p;
  `);
  await db.exec(parent.slice(parent.indexOf('CREATE FUNCTION private.consultation_fold_v2'), parent.indexOf('CREATE FUNCTION private.consultation_features_v2')));
  await db.exec(before);
  // Minimal import dependency with the exact live patch anchor; no production import.
  await db.exec(`CREATE FUNCTION public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)
   RETURNS jsonb LANGUAGE plpgsql AS $f$
   DECLARE v_row jsonb:=$8; v_piece_name text:=$2; v_route text:=$3;
    v_no_physical_barcode boolean:=$9; v_routed_without_label boolean:=false;
   BEGIN
    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = '' THEN
       RAISE EXCEPTION 'missing code or route';
      END IF;
    END IF;
    RETURN jsonb_build_object('routed',v_routed_without_label);
   END $f$;`);
  const snapshot = (await db.query('SELECT to_jsonb(p) AS p FROM public.production_pieces p ORDER BY id')).rows;
  function cells(group = '4667', project = 'Cozinha', order = '147459', name = 'GALLARDO ZERO') {
    const c = Array(33).fill('');
    Object.assign(c, {1:project,4:'1',5:'826',6:'451.5',7:'6',11:name,13:'GALZ01.1',28:order,31:group});
    return c;
  }
  const seed = [
    [1,cells()], [2,cells('4667','Cozinha','147459','RECORTE DE BORDA')],
    [3,cells('4667','Sala')], [4,cells('4640')], [5,cells('4667','Cozinha','999999')],
  ];
  for (const [n,c] of seed) await db.query('INSERT INTO public.pcp_import_rows VALUES($1,$2,$3,$4,$5)', [uid(10),String(n),n,JSON.stringify(c),uid(20)]);
  await db.query('INSERT INTO public.pcp_import_rows VALUES($1,$2,$3,$4,$5)', [uid(10),'other-sector',6,JSON.stringify(cells()),uid(21)]);
  await db.exec(migration);
  await check('travessa Maranelo sem etiqueta segue roteiro do arquivo em novas importações', async () => {
    for (const [name,unlabelled,expected] of [['TRAVESSA MARANELLO',true,true],['TRAVESSA MARANELO',true,true],['PTA MARANELLO',true,false],['TRAVESSA MARANELO',false,false]]) {
      const got=(await db.query("SELECT public.commit_pcp_import($1,$2,$3,'','','',1,$4,$5) AS result",[uid(10),name,'CORTAR-BORDEAR',JSON.stringify({pieceCode:'MAR01.1'}),unlabelled])).rows[0].result;
      assert.equal(got.routed,expected);
    }
  });
  await check('corrige caches sem alterar produção, roteiro, leitura ou quantidade', async () => {
    assert.deepEqual((await db.query('SELECT to_jsonb(p) AS p FROM public.production_pieces p ORDER BY id')).rows, snapshot);
    assert.deepEqual((await db.query('SELECT categories FROM private.consultation_piece_features_v2 ORDER BY piece_id')).rows.map(r=>r.categories), [[],['maranello','joinery']]);
    assert.deepEqual((await db.query("SELECT categories FROM private.consultation_source_features_v2 ORDER BY body->>'id'")).rows.map(r=>r.categories), [[],['maranello','joinery']]);
  });
  await check('categorias SQL e frontend permanecem iguais em todos os casos compartilhados', async () => {
    for (const c of CONSULTATION_CATEGORY_CASES) {
      const got = (await db.query('SELECT categories FROM private.consultation_features_v2($1::jsonb)', [JSON.stringify(c.piece)])).rows[0].categories;
      assert.deepEqual(got,c.categories,c.note);
    }
  });
  await setting('test.actor',uid(30)); await setting('test.can_view','true');
  await setting('test.sector',uid(20)); await setting('test.sector_allowed','true');
  await db.exec('SET ROLE authenticated');
  await check('RPC respeita setor, lote, pedido, projeto e agrupamento', async () => {
    assert.deepEqual((await rows()).rows.map(r=>r.row_number), [1,2,3,4]);
    assert.deepEqual((await rows('4640')).rows.map(r=>r.row_number), [4]);
    assert.deepEqual((await rows(null,'888888')).rows, []);
    await assert.rejects(db.query('SELECT * FROM public.pcp_import_rows'), /permission denied/);
  });
  await check('nega sessão ausente, falta de consulta e setor não autorizado', async () => {
    await setting('test.actor',''); await assert.rejects(rows(), /Sem permissão/); await setting('test.actor',uid(30));
    await setting('test.can_view','false'); await assert.rejects(rows(), /Sem permissão/); await setting('test.can_view','true');
    await setting('test.sector',''); await assert.rejects(rows(), /Setor não autorizado/); await setting('test.sector',uid(20));
    await setting('test.sector_allowed','false'); await assert.rejects(rows(), /Setor não autorizado/); await setting('test.sector_allowed','true');
    await assert.rejects(rows(null,'147459','invalid'), /Origem da composição inválida/);
    await assert.rejects(rows(''), /Origem da composição inválida/);
  });
  await db.exec('RESET ROLE');
  await check('anônimo não recebe execução da consulta pública nem privada', async () => {
    const a=(await db.query("SELECT has_function_privilege('anon','public.get_piece_construction_rows_v1(uuid,text,text,text)','execute') a, has_function_privilege('anon','private.get_piece_construction_rows_v1(uuid,text,text,text)','execute') b")).rows[0];
    assert.deepEqual(a,{a:false,b:false});
  });
  await check('limita consultas grandes com sentinela de 301 linhas para rejeição pelo cliente', async () => {
    for(let n=10;n<312;n++) await db.query('INSERT INTO public.pcp_import_rows VALUES($1,$2,$3,$4,$5)', [uid(10),String(n),n,JSON.stringify(cells('large')),uid(20)]);
    assert.equal((await rows('large')).rows.length,301);
  });
  await check('migração é reaplicável e rollback restaura a classificação anterior', async () => {
    await db.exec(migration);
    await db.exec(rollback);
    assert.equal((await db.query("SELECT to_regprocedure('public.get_piece_construction_rows_v1(uuid,text,text,text)') AS f")).rows[0].f,null);
    assert.deepEqual((await db.query('SELECT categories FROM private.consultation_piece_features_v2 ORDER BY piece_id')).rows.map(r=>r.categories), [['maranello','joinery'],['maranello','joinery']]);
    assert.deepEqual((await db.query('SELECT to_jsonb(p) AS p FROM public.production_pieces p ORDER BY id')).rows,snapshot);
  });
  console.log(JSON.stringify({ok:true,checks,categoryCases:CONSULTATION_CATEGORY_CASES.length}));
} finally { await db.close(); }
