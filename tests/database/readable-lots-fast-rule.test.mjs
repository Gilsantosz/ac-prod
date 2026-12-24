import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Prova da migração 20261224060000: a regra de lotes visíveis por perfil muda de caminho, não de
// resultado. A regra original (texto da migração 20261118165331, o mesmo da produção) e a nova são
// instaladas lado a lado num Postgres isolado e comparadas em casos montados, um para cada condição
// da regra, e em cenários sorteados. Qualquer diferença, inclusive de linhas repetidas, reprova.
const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const md5 = text => createHash('md5').update(text).digest('hex');
const migration = await read('supabase/migrations/20261224060000_readable_lots_fast_rule_v2.sql');
const rollback = await read('supabase/rollbacks/20261224060000_readable_lots_fast_rule_v2.sql');
const original = await read('supabase/migrations/20261118165331_readable_lots_transaction_cache_v1.sql');

const RULE = 'private.current_profile_readable_lot_ids_uncached_v1()';
const REFERENCE = 'private.current_profile_readable_lot_ids_reference_v1()';
const INDEX = 'public.production_pieces_completed_route_types_v1';
const OLD_DEFINITION_MD5 = '75fecd5fd1c60d6a927dce38164708f7';
const OLD_BODY_MD5 = '25f405b92db3202ba507f5623bc53255';
const NEW_DEFINITION_MD5 = '0a84c88f828cf5f0ce91c9ce98b68652';
const WORLDS = Number(process.env.LEOFLOW_READABLE_LOTS_WORLDS || 250);
const SEED = Number(process.env.LEOFLOW_READABLE_LOTS_SEED || 20261224);

const statement = (sql, header) => {
  const start = sql.indexOf(header);
  assert.notEqual(start, -1, `${header} ausente`);
  const end = sql.indexOf('$function$\n;', sql.indexOf('AS $function$', start));
  assert.notEqual(end, -1, `fim de ${header} ausente`);
  return sql.slice(start, end + '$function$\n;'.length);
};
const body = text => text.slice(text.indexOf('AS $function$') + 'AS $function$'.length, text.lastIndexOf('$function$'));
const originalRule = statement(original, `CREATE FUNCTION ${RULE}`);
const newRule = statement(migration, `CREATE OR REPLACE FUNCTION ${RULE}`);

let checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };

// 1. O ponto de partida é a regra vigente, e a migração só toca no que anuncia.
check(md5(body(originalRule)), OLD_BODY_MD5, 'a regra original do repositório é a da produção');
assert.match(migration, new RegExp(`md5\\(rule_def\\) IS DISTINCT FROM '${OLD_DEFINITION_MD5}'`));
assert.match(migration, new RegExp(`IS DISTINCT FROM '${OLD_BODY_MD5}'`));
assert.match(migration, /REVOKE ALL ON FUNCTION private\.current_profile_readable_lot_ids_reference_v1\(\) FROM PUBLIC,anon,authenticated,service_role;/);
assert.match(migration, /REVOKE ALL ON FUNCTION private\.current_profile_readable_lot_ids_uncached_v1\(\) FROM PUBLIC,anon,authenticated,service_role;/);
assert.doesNotMatch(migration, /FUNCTION public\.current_profile_readable_lot_ids\(\)/, 'a função pública não muda');
assert.doesNotMatch(migration, /CREATE[^;]*current_profile_readable_lot_ids_among_v1/, 'a cópia usada pela coleta não muda');
// O trecho da conclusão pela embalagem externa fica com o texto original, letra por letra.
const externalFrom = text => text.slice(text.indexOf('        ) OR EXISTS (\n          SELECT 1 FROM public.production_pieces piece'));
check(externalFrom(body(newRule)), externalFrom(body(originalRule)), 'trecho da embalagem externa inalterado');
checks += 5;

const db = new PGlite();
const one = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
const uuid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lit = value => value === null || value === undefined ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`;
const arr = value => value === null || value === undefined ? 'NULL' : `ARRAY[${value.map(lit).join(',')}]::text[]`;
const S1 = uuid(9001), S2 = uuid(9002), ACTOR = uuid(9900);

await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
CREATE SCHEMA private; CREATE SCHEMA sector_workspace;
CREATE TABLE public.production_lots(id uuid PRIMARY KEY, sector_id uuid, current_cell text, pcp_import_batch_id uuid, production_order_id uuid, order_id uuid);
CREATE TABLE public.production_lot_items(lot_id uuid, current_cell text, sector_id uuid);
CREATE TABLE public.production_routes(lot_id uuid, cell_name text, sector_id uuid);
CREATE TABLE public.production_stage_readings(lot_id uuid, cell_name text, sector_id uuid);
CREATE TABLE public.production_collection_events(lot_id uuid, cell_name text, sector_id uuid);
CREATE TABLE public.production_entries(production_order_id uuid, cell text, sector_id uuid);
CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.production_lots WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE VIEW sector_workspace.production_lot_items AS SELECT * FROM public.production_lot_items WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE VIEW sector_workspace.production_routes AS SELECT * FROM public.production_routes WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE VIEW sector_workspace.production_stage_readings AS SELECT * FROM public.production_stage_readings WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE VIEW sector_workspace.production_collection_events AS SELECT * FROM public.production_collection_events WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE VIEW sector_workspace.production_entries AS SELECT * FROM public.production_entries WHERE sector_id=nullif(current_setting('test.sector',true),'')::uuid;
CREATE TABLE public.production_pieces(id uuid PRIMARY KEY, lot_id uuid, pcp_import_batch_id uuid, is_active boolean, status text, packaging_status text,
  current_stage text, route_steps text[], completed_steps text[]);
-- Os mesmos índices da produção que a regra usa.
CREATE INDEX idx_production_pieces_lot_id ON public.production_pieces(lot_id);
CREATE INDEX idx_production_pieces_batch_lot ON public.production_pieces(pcp_import_batch_id, lot_id);
CREATE INDEX consultation_planned_stage_lookup_v3 ON public.production_pieces(lot_id, current_stage, id)
  WHERE is_active IS TRUE AND (status IS NULL OR lower(btrim(status)) NOT IN ('cancelled','canceled','replaced'));
CREATE INDEX consultation_completed_piece_lookup_v3 ON public.production_pieces(lot_id, id) INCLUDE (pcp_import_batch_id, route_steps, completed_steps)
  WHERE is_active IS TRUE AND status='completed' AND packaging_status='packed';
CREATE TABLE private.ws_ownership(relation_name text, resource_id text, sector_id uuid, PRIMARY KEY(relation_name, resource_id));
CREATE TABLE private.external_packaging_imports(id uuid PRIMARY KEY, batch_id uuid, sector_id uuid, state text);
CREATE TABLE private.external_packaging_decisions(import_id uuid, piece_id uuid, root_piece_id uuid, processed boolean, action text, result text, route_prefix text[]);
CREATE INDEX ON private.external_packaging_decisions(piece_id);
CREATE TABLE private.external_packaging_evidence(import_id uuid, piece_id uuid, step_code text);
CREATE TABLE public.routing_steps(code text, name text, active boolean, sequence integer, created_at timestamptz DEFAULT now());
INSERT INTO public.routing_steps(code,name,active,sequence) VALUES ('cut','Corte',true,1),('edge','Borda',true,2),('drill','Furação',true,3),
  ('cnc','Usinagem CNC',true,4),('joinery','Marcenaria',true,5),('separation','Separação',true,6),('packaging','Embalagem',true,7),
  ('shipping','Expedição',true,8),('packaging','Caixa final',true,9),('retired','Corte antigo',false,10);

CREATE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('test.actor',true),'')::uuid$$;
CREATE FUNCTION private.file_job_context_trusted_v1() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT true$$;
CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.global',true)='true'$$;
CREATE FUNCTION public.can_view_order_consultation() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.consult',true)='true'$$;
CREATE FUNCTION private.current_profile_authorized_cells() RETURNS SETOF text LANGUAGE sql STABLE AS
  $$SELECT jsonb_array_elements_text(coalesce(nullif(current_setting('test.cells',true),''),'[]')::jsonb)$$;
-- Texto das três funções de nome de etapa como está no banco.
CREATE FUNCTION public.normalize_production_name(p_value text) RETURNS text LANGUAGE sql IMMUTABLE SET search_path TO '' AS $$
  select regexp_replace(
    translate(
      lower(trim(coalesce(p_value, ''))),
      'áàâãäéèêëíìîïóòôõöúùûüç',
      'aaaaaeeeeiiiiooooouuuuc'
    ),
    '[^a-z0-9]+',
    '',
    'g'
  );
$$;
CREATE FUNCTION public.canonical_production_stage_name(p_value text) RETURNS text LANGUAGE plpgsql IMMUTABLE SET search_path TO '' AS $$
declare
  v_normalized text := public.normalize_production_name(p_value);
begin
  return case
    when v_normalized in ('corte', 'cut', 'cutting') then 'cut'
    when v_normalized in ('borda', 'bordo', 'edge', 'edging') then 'edge'
    when v_normalized in ('fura', 'furacao', 'furadeira', 'drill', 'drilling') then 'drill'
    when v_normalized in ('usinagem', 'usinagemcnc', 'cnc') then 'cnc'
    when v_normalized in ('marcenaria', 'joinery') then 'joinery'
    when v_normalized in ('separacao', 'separation') then 'separation'
    when v_normalized in ('embalagem', 'packaging') then 'packaging'
    when v_normalized in ('expedicao', 'shipping') then 'shipping'
    else null
  end;
end;
$$;
CREATE FUNCTION public.normalize_route_step_code(p_value text) RETURNS text LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO pg_catalog, public, pg_temp AS $$
DECLARE v_value text := lower(btrim(COALESCE(p_value, ''))); v_code text;
BEGIN
  IF v_value = '' THEN RETURN NULL; END IF;
  SELECT step.code INTO v_code FROM public.routing_steps step
  WHERE step.active IS DISTINCT FROM false AND (lower(btrim(step.code)) = v_value OR lower(btrim(step.name)) = v_value)
  ORDER BY step.sequence NULLS LAST, step.created_at LIMIT 1;
  RETURN COALESCE(v_code, CASE
      WHEN v_value IN ('borda', 'bordo') THEN 'edge'
      WHEN v_value IN ('usinagem', 'usinagem cnc') THEN 'cnc'
      WHEN v_value IN ('furacao', 'furação') THEN 'drill'
      WHEN v_value = 'corte' THEN 'cut'
      WHEN v_value = 'marcenaria' THEN 'joinery'
      WHEN v_value IN ('separacao', 'separação') THEN 'separation'
      WHEN v_value = 'embalagem' THEN 'packaging'
      ELSE v_value END);
END; $$;

CREATE TABLE private.collection_piece_status_scope_contract_v1(singleton boolean PRIMARY KEY, contract jsonb, envelope jsonb);
CREATE TABLE private.file_job_contract_journal_v1(name text PRIMARY KEY, before_snapshot jsonb, after_snapshot jsonb);
-- O validador real compara cada função do contrato com a instalada; aqui, o mesmo para as funções listadas.
CREATE FUNCTION private.collection_piece_status_contract_valid_v1() RETURNS boolean LANGUAGE sql STABLE AS $$
  SELECT coalesce((SELECT (SELECT jsonb_agg(jsonb_build_object('signature',v.signature,'body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),
      'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) ORDER BY v.signature)
    FROM jsonb_to_recordset(saved.contract->'functions') v(signature text) JOIN pg_proc p ON p.oid=to_regprocedure(v.signature))=saved.contract->'functions'
    AND saved.envelope='{"guard":"unchanged"}'::jsonb
  FROM private.collection_piece_status_scope_contract_v1 saved WHERE saved.singleton),false)$$;
`);
await db.exec(originalRule);
await db.exec(`REVOKE ALL ON FUNCTION ${RULE} FROM PUBLIC, anon, authenticated, service_role;
INSERT INTO private.collection_piece_status_scope_contract_v1
SELECT true, jsonb_build_object('unrelated','preserved','functions',(SELECT jsonb_agg(jsonb_build_object('signature',v.signature,'body_md5',md5(pg_get_functiondef(p.oid)),
  'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) ORDER BY v.signature)
  FROM (VALUES ('${RULE}'),('public.can_view_order_consultation()'),('public.canonical_production_stage_name(text)')) v(signature)
  JOIN pg_proc p ON p.oid=to_regprocedure(v.signature))), '{"guard":"unchanged"}'::jsonb;`);

const definition = signature => one(`SELECT pg_get_functiondef('${signature}'::regprocedure)`);
const metadata = signature => one(`SELECT to_jsonb(p)-'prosrc'-'oid' FROM pg_proc p WHERE p.oid='${signature}'::regprocedure`);
const contract = () => one('SELECT to_jsonb(c) FROM private.collection_piece_status_scope_contract_v1 c WHERE singleton');
const valid = () => one('SELECT private.collection_piece_status_contract_valid_v1()');

// 2. Aplicação: só a versão conhecida é aceita; aplicar duas vezes dá no mesmo.
check(md5(await definition(RULE)), OLD_DEFINITION_MD5, 'definição de partida igual à da produção');
check(await valid(), true, 'contrato válido antes');
const contractBefore = await contract();
const metadataBefore = await metadata(RULE);
await db.exec(migration);
await db.exec(migration);
check(md5(await definition(RULE)), NEW_DEFINITION_MD5, 'definição nova com a impressão digital esperada');
check(await one(`SELECT md5(prosrc) FROM pg_proc WHERE oid='${REFERENCE}'::regprocedure`), OLD_BODY_MD5, 'a regra original fica guardada sem alteração');
check((await definition(REFERENCE)).replace('current_profile_readable_lot_ids_reference_v1', 'current_profile_readable_lot_ids_uncached_v1'),
  originalRule.replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION').replace(/\$function\$\n;$/, '$function$\n'), 'cópia de referência = definição original');
check(await metadata(RULE), metadataBefore, 'dono, permissões, configuração e volatilidade iguais');
check(await one(`SELECT proacl::text FROM pg_proc WHERE oid='${REFERENCE}'::regprocedure`), await one(`SELECT proacl::text FROM pg_proc WHERE oid='${RULE}'::regprocedure`), 'cópia de referência fechada como a regra');
check(await valid(), true, 'contrato válido depois');
const contractAfter = await contract();
check(contractAfter.contract.functions.filter(entry => entry.signature !== RULE), contractBefore.contract.functions.filter(entry => entry.signature !== RULE), 'outras entradas do contrato intactas');
check({ ...contractAfter.contract.functions.find(entry => entry.signature === RULE), body_md5: OLD_DEFINITION_MD5 },
  contractBefore.contract.functions.find(entry => entry.signature === RULE), 'na entrada da regra muda só a impressão digital');
check(await one(`SELECT indisvalid FROM pg_index WHERE indexrelid='${INDEX}'::regclass`), true, 'índice dos tipos de rota criado');

// 3. Comparação.
const TABLES = ['public.production_lots', 'public.production_lot_items', 'public.production_routes', 'public.production_stage_readings',
  'public.production_collection_events', 'public.production_entries', 'public.production_pieces', 'private.ws_ownership',
  'private.external_packaging_imports', 'private.external_packaging_decisions', 'private.external_packaging_evidence'];
const context = ({ actor = ACTOR, sector = S1, cells = ['Corte'], consult = true, global = false }) =>
  db.query("SELECT set_config('test.actor',$1,false),set_config('test.sector',$2,false),set_config('test.cells',$3,false),set_config('test.consult',$4,false),set_config('test.global',$5,false)",
    [actor ?? '', sector ?? '', JSON.stringify(cells), String(consult), String(global)]);
let comparisons = 0, nonEmpty = 0;
const compare = async label => {
  const row = (await db.query(`SELECT ARRAY(SELECT x::text FROM ${REFERENCE} x ORDER BY 1) reference, ARRAY(SELECT x::text FROM ${RULE} x ORDER BY 1) fast`)).rows[0];
  assert.deepEqual(row.fast, row.reference, `resultado diferente: ${label}`);
  comparisons++; if (row.reference.length) nonEmpty++;
  return row.reference;
};

// Um lote concluído pela embalagem externa, como no teste do acesso oficial.
const LOT = uuid(1), PIECE = uuid(100), BATCH = uuid(10), IMPORT = uuid(500);
const baseline = async () => {
  await db.exec(`TRUNCATE ${TABLES.join(',')};
  INSERT INTO public.production_lots VALUES ('${LOT}','${S1}',NULL,'${BATCH}',NULL,NULL),('${uuid(2)}','${S1}','Corte','${uuid(11)}','${uuid(701)}',NULL),('${uuid(3)}','${S2}',NULL,'${uuid(12)}',NULL,NULL);
  INSERT INTO public.production_pieces VALUES ('${PIECE}','${LOT}','${BATCH}',true,'completed','packed','Concluída',ARRAY['cut','edge','packaging'],ARRAY['cut','edge','packaging']);
  INSERT INTO private.external_packaging_imports VALUES ('${IMPORT}','${BATCH}','${S1}','completed');
  INSERT INTO private.external_packaging_decisions VALUES ('${IMPORT}','${PIECE}','${PIECE}',true,'complete','externally_completed',ARRAY['cut','edge','packaging']);
  INSERT INTO private.external_packaging_evidence SELECT '${IMPORT}','${PIECE}',unnest(ARRAY['cut','edge','packaging']);
  INSERT INTO private.ws_ownership VALUES ('production_lots','${LOT}','${S1}'),('production_pieces','${PIECE}','${S1}'),('production_lots','${uuid(2)}','${S1}'),('production_lots','${uuid(3)}','${S2}');`);
  await context({});
};
const sees = async (label, lot = LOT) => (await compare(label)).includes(lot);

await baseline();
check(await sees('lote concluído pela embalagem externa'), true, 'lote concluído pela embalagem externa é visível');
check(await sees('lote pela célula atual', uuid(2)), true, 'lote na célula do perfil é visível');
const externalNegatives = [
  ['sem usuário', () => context({ actor: null })],
  ['sem permissão de consulta', () => context({ consult: false })],
  ['outro setor selecionado', () => context({ sector: S2 })],
  ['célula sem relação com a rota', () => context({ cells: ['Furação'] })],
  ['nenhuma célula', () => context({ cells: [] })],
  ['importação só em prévia', () => db.exec("UPDATE private.external_packaging_imports SET state='preview'")],
  ['decisão não processada', () => db.exec('UPDATE private.external_packaging_decisions SET processed=false')],
  ['ação que não é conclusão', () => db.exec("UPDATE private.external_packaging_decisions SET action='missing'")],
  ['resultado que não é conclusão externa', () => db.exec("UPDATE private.external_packaging_decisions SET result='already_completed'")],
  ['sem importação', () => db.exec('DELETE FROM private.external_packaging_imports')],
  ['falta comprovante de uma etapa', () => db.exec("DELETE FROM private.external_packaging_evidence WHERE step_code='edge'")],
  ['etapa do prefixo não concluída na peça', () => db.exec("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','packaging']")],
  ['peça inativa', () => db.exec('UPDATE public.production_pieces SET is_active=false')],
  ['peça não concluída', () => db.exec("UPDATE public.production_pieces SET status='blocked',current_stage='blocked'")],
  ['peça não embalada', () => db.exec("UPDATE public.production_pieces SET packaging_status='pending'")],
  ['peça de outro setor', () => db.exec(`UPDATE private.ws_ownership SET sector_id='${S2}' WHERE relation_name='production_pieces'`)],
  ['lote sem setor registrado', () => db.exec("DELETE FROM private.ws_ownership WHERE relation_name='production_lots'")],
  ['importação de outro setor', () => db.exec(`UPDATE private.external_packaging_imports SET sector_id='${S2}'`)],
  ['importação de outro arquivo', () => db.exec(`UPDATE private.external_packaging_imports SET batch_id='${uuid(11)}'`)],
  ['lote de outro arquivo', () => db.exec(`UPDATE public.production_lots SET pcp_import_batch_id='${uuid(11)}' WHERE id='${LOT}'`)],
  ['peça de outro arquivo', () => db.exec(`UPDATE public.production_pieces SET pcp_import_batch_id='${uuid(11)}'`)],
  ['rota sem relação com o prefixo', () => db.exec("UPDATE public.production_pieces SET route_steps=ARRAY['cnc','packaging']")],
  ['prefixo vazio', () => db.exec("UPDATE private.external_packaging_decisions SET route_prefix='{}'")],
  ['prefixo sem valor', () => db.exec('UPDATE private.external_packaging_decisions SET route_prefix=NULL')],
  ['prefixo maior que a rota', () => db.exec("UPDATE private.external_packaging_decisions SET route_prefix=ARRAY['cut','edge','packaging','shipping']")],
  ['prefixo que não termina em embalagem', () => db.exec("UPDATE private.external_packaging_decisions SET route_prefix=ARRAY['cut','edge']")],
  ['peça original em outro lote', () => db.exec(`INSERT INTO public.production_pieces VALUES ('${uuid(101)}','${uuid(2)}','${BATCH}',true,'replaced','pending',NULL,ARRAY['cut','edge','packaging'],NULL);
    INSERT INTO private.ws_ownership VALUES ('production_pieces','${uuid(101)}','${S1}'); UPDATE private.external_packaging_decisions SET root_piece_id='${uuid(101)}'`)],
  ['peça original de outro setor', () => db.exec(`INSERT INTO public.production_pieces VALUES ('${uuid(101)}','${LOT}','${BATCH}',true,'replaced','pending',NULL,ARRAY['cut','edge','packaging'],NULL);
    INSERT INTO private.ws_ownership VALUES ('production_pieces','${uuid(101)}','${S2}'); UPDATE private.external_packaging_decisions SET root_piece_id='${uuid(101)}'`)],
  ['lote com célula atual de outro perfil', () => db.exec(`UPDATE public.production_lots SET current_cell='Furação' WHERE id='${LOT}'`)],
];
for (const [label, change] of externalNegatives) {
  await baseline(); await change();
  check(await sees(label), false, `${label}: lote não é visível`);
}
// Casos em que o lote continua visível.
await baseline(); await db.exec("UPDATE public.production_pieces SET route_steps=ARRAY['cut','edge','packaging','shipping'],completed_steps=ARRAY['cut','edge','packaging','shipping']");
await context({ cells: ['Expedição'] });
check(await sees('expedição futura não comprovada'), false, 'expedição depois do prefixo comprovado não dá acesso');
await context({ cells: ['Corte'] });
check(await sees('prefixo comprovado com etapa posterior'), true, 'prefixo comprovado continua visível com etapa posterior');
await baseline(); await db.exec(`INSERT INTO public.production_pieces VALUES ('${uuid(101)}','${LOT}','${BATCH}',true,'replaced','pending',NULL,ARRAY['Corte','Borda','Embalagem'],NULL);
  INSERT INTO private.ws_ownership VALUES ('production_pieces','${uuid(101)}','${S1}'); UPDATE private.external_packaging_decisions SET root_piece_id='${uuid(101)}'`);
check(await sees('peça de reposição com original no mesmo lote'), true, 'reposição com a peça original no mesmo lote é visível');
await baseline(); await db.exec(`UPDATE public.production_pieces SET route_steps=ARRAY['Corte','Borda','Caixa final'],completed_steps=ARRAY['Corte','Borda','Caixa final'];
  UPDATE private.external_packaging_decisions SET route_prefix=ARRAY['Corte','Borda','Caixa final']`);
check(await sees('nome de etapa traduzido pelo cadastro de etapas'), true, 'etapa com nome do cadastro vale como embalagem');
await baseline(); await db.exec(`UPDATE public.production_lots SET current_cell='   ' WHERE id='${LOT}'`);
check(await sees('célula atual em branco'), true, 'célula atual só com espaços conta como vazia');
await baseline(); await context({ cells: ['Corte', 'Corte', 'Embalagem', 'Célula sem etapa'] });
check(await sees('células repetidas e sem etapa'), true, 'células repetidas não mudam o resultado');
await baseline(); await context({ global: true });
check((await compare('acesso global')).sort(), [LOT, uuid(2)].sort(), 'acesso global vê os lotes do setor selecionado');

// Peça ainda numa etapa atendida pelo perfil.
const planned = async () => {
  await db.exec(`TRUNCATE ${TABLES.join(',')};
  INSERT INTO public.production_lots VALUES ('${LOT}','${S1}',NULL,'${BATCH}',NULL,NULL);
  INSERT INTO public.production_pieces VALUES ('${PIECE}','${LOT}','${BATCH}',true,'in_progress','pending','edge',ARRAY['cut','edge','packaging'],ARRAY['cut']);
  INSERT INTO private.ws_ownership VALUES ('production_lots','${LOT}','${S1}'),('production_pieces','${PIECE}','${S1}');`);
  await context({ cells: ['Borda'] });
};
await planned();
check(await sees('peça na etapa do perfil'), true, 'peça na etapa atendida torna o lote visível');
const plannedNegatives = [
  ['etapa de outro perfil', () => context({ cells: ['Corte'] })],
  ['sem permissão de consulta', () => context({ cells: ['Borda'], consult: false })],
  ['peça cancelada', () => db.exec("UPDATE public.production_pieces SET status=' Cancelled '")],
  ['peça substituída', () => db.exec("UPDATE public.production_pieces SET status='replaced'")],
  ['peça inativa', () => db.exec('UPDATE public.production_pieces SET is_active=NULL')],
  ['etapa atual fora da rota', () => db.exec("UPDATE public.production_pieces SET route_steps=ARRAY['cut','packaging']")],
  ['peça sem rota', () => db.exec('UPDATE public.production_pieces SET route_steps=NULL')],
  ['peça sem etapa atual', () => db.exec('UPDATE public.production_pieces SET current_stage=NULL')],
  ['etapa atual com outra grafia', () => db.exec("UPDATE public.production_pieces SET current_stage='Edge'")],
  ['peça de outro setor', () => db.exec(`UPDATE private.ws_ownership SET sector_id='${S2}' WHERE relation_name='production_pieces'`)],
  ['peça sem setor registrado', () => db.exec("DELETE FROM private.ws_ownership WHERE relation_name='production_pieces'")],
  ['lote sem setor registrado', () => db.exec("DELETE FROM private.ws_ownership WHERE relation_name='production_lots'")],
  ['lote com célula atual de outro perfil', () => db.exec(`UPDATE public.production_lots SET current_cell='Corte' WHERE id='${LOT}'`)],
];
for (const [label, change] of plannedNegatives) {
  await planned(); await change();
  check(await sees(label), false, `${label}: lote não é visível`);
}
await planned(); await db.exec("UPDATE public.production_pieces SET status=NULL");
check(await sees('peça sem situação'), true, 'peça sem situação conta como ativa');

// Acesso direto: cada uma das seis origens, com e sem a célula do perfil.
const direct = async source => {
  await db.exec(`TRUNCATE ${TABLES.join(',')};
  INSERT INTO public.production_lots VALUES ('${LOT}','${S1}','Furação','${BATCH}','${uuid(701)}','${uuid(702)}'),('${uuid(2)}','${S1}',NULL,'${BATCH}',NULL,'${uuid(703)}');`);
  await db.exec(source);
  await context({ cells: ['Corte', 'Embalagem'], consult: false });
};
const directSources = [
  ['célula atual do lote', `UPDATE public.production_lots SET current_cell='Corte' WHERE id='${LOT}'`, `UPDATE public.production_lots SET current_cell='corte' WHERE id='${LOT}'`],
  ['item do lote', `INSERT INTO public.production_lot_items VALUES ('${LOT}','Embalagem','${S1}')`, `INSERT INTO public.production_lot_items VALUES ('${LOT}','Embalagem','${S2}')`],
  ['rota do lote', `INSERT INTO public.production_routes VALUES ('${LOT}','Corte','${S1}')`, `INSERT INTO public.production_routes VALUES ('${LOT}','Borda','${S1}')`],
  ['leitura de etapa', `INSERT INTO public.production_stage_readings VALUES ('${LOT}','Corte','${S1}')`, `INSERT INTO public.production_stage_readings VALUES ('${LOT}',NULL,'${S1}')`],
  ['evento de coleta', `INSERT INTO public.production_collection_events VALUES ('${LOT}','Embalagem','${S1}')`, `INSERT INTO public.production_collection_events VALUES ('${uuid(3)}','Embalagem','${S1}')`],
  ['apontamento do pedido do lote', `INSERT INTO public.production_entries VALUES ('${uuid(701)}','Corte','${S1}')`, `INSERT INTO public.production_entries VALUES ('${uuid(702)}','Corte','${S1}')`],
];
for (const [label, positive, negative] of directSources) {
  await direct(positive);
  check(await sees(`acesso direto: ${label}`), true, `${label} na célula do perfil torna o lote visível`);
  await direct(negative);
  check(await sees(`acesso direto negado: ${label}`), false, `${label} fora do alcance do perfil não torna o lote visível`);
}
await direct(`INSERT INTO public.production_entries VALUES ('${uuid(703)}','Corte','${S1}')`);
check(await sees('apontamento pelo pedido antigo', uuid(2)), true, 'apontamento vale também pelo pedido antigo do lote');
// Evento de coleta aponta para um lote de fora do setor: a regra antiga não devolve, a nova também não.
await direct(`INSERT INTO public.production_collection_events VALUES ('${uuid(77)}','Corte','${S1}')`);
check(await compare('evento de lote que não é do setor'), [], 'lote de fora do setor não aparece pelo acesso direto');

// Sem o índice dos tipos de rota, quem responde é a regra original.
await baseline();
await db.exec(`DROP INDEX ${INDEX}`);
check(await sees('sem o índice dos tipos de rota'), true, 'sem o índice o resultado é o mesmo');
await db.exec(`CREATE INDEX production_pieces_completed_route_types_v1 ON public.production_pieces USING btree (route_steps) WHERE is_active IS TRUE AND status='completed' AND packaging_status='packed'`);

// 4. Cenários sorteados: setups coerentes de cada ramo, estragados ao acaso, mais ruído.
let seed = SEED >>> 0;
const random = () => { seed = (seed + 0x6D2B79F5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const int = n => Math.floor(random() * n);
const pick = list => list[int(list.length)];
const chance = p => random() < p;
const CELLS = ['Corte', 'Borda', 'Furação', 'Usinagem CNC', 'Marcenaria', 'Separação', 'Embalagem', 'Expedição', 'Caixa final', 'Célula X', 'corte', ' Corte '];
const STAGES = ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging', 'shipping', 'Concluída', 'Cut', 'blocked', null];
const STEPS = ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation', 'packaging', 'shipping', 'Corte', 'Borda', 'Embalagem', 'Expedição', 'Caixa final', 'usinagem cnc', 'passo livre', ''];
const STATUSES = [null, 'completed', 'in_progress', 'cancelled', 'Canceled', ' replaced ', 'blocked'];
const route = () => chance(0.06) ? null : Array.from({ length: int(6) }, () => pick(STEPS));
const goodRoute = () => { const steps = ['cut', 'edge', 'drill', 'cnc', 'joinery', 'separation'].filter(() => chance(0.45)); return [...steps, chance(0.8) ? 'packaging' : 'Embalagem', ...(chance(0.25) ? ['shipping'] : [])]; };
const SECTORS = [S1, S2];
let expectedVisible = 0;

for (let world = 0; world < WORLDS; world++) {
  const sql = [`TRUNCATE ${TABLES.join(',')}`];
  const batches = [uuid(10), uuid(11), uuid(12)];
  const imports = batches.flatMap((batch, index) => SECTORS.map((sector, s) => ({ id: uuid(500 + index * 2 + s), batch, sector, state: chance(0.85) ? 'completed' : 'preview' })));
  for (const item of imports) { item.inserted = chance(0.9); if (item.inserted) sql.push(`INSERT INTO private.external_packaging_imports VALUES ('${item.id}','${item.batch}','${item.sector}','${item.state}')`); }
  const lots = Array.from({ length: 4 + int(6) }, (_, index) => ({ id: uuid(1 + index), sector: chance(0.8) ? S1 : S2, cell: chance(0.7) ? pick([null, null, '', '  ']) : pick(CELLS),
    batch: pick(batches), order: chance(0.5) ? uuid(700 + int(6)) : null, legacy: chance(0.4) ? uuid(700 + int(6)) : null }));
  const sure = [];
  let pieceNumber = 100;
  for (const lot of lots) {
    sql.push(`INSERT INTO public.production_lots VALUES ('${lot.id}','${lot.sector}',${lit(lot.cell)},'${lot.batch}',${lit(lot.order)},${lit(lot.legacy)})`);
    if (chance(0.92)) sql.push(`INSERT INTO private.ws_ownership VALUES ('production_lots','${lot.id}','${chance(0.93) ? lot.sector : pick(SECTORS)}')`);
    const kind = pick(['external', 'external', 'planned', 'noise', 'empty']);
    if (kind === 'external') {
      // Setup completo da conclusão externa, com zero a dois estragos.
      const steps = goodRoute(); const cut = steps.findIndex(step => ['packaging', 'Embalagem'].includes(step)) + 1;
      const piece = { id: uuid(pieceNumber++), lot: lot.id, batch: lot.batch, active: true, status: 'completed', packed: 'packed', stage: 'Concluída', route: steps, done: [...steps] };
      const sameRoute = chance(0.8);
      const original = chance(0.3) ? { id: uuid(pieceNumber++), lot: lot.id, batch: lot.batch, active: chance(0.5), status: 'replaced', packed: 'pending', stage: null, route: sameRoute ? [...steps] : route(), done: null } : piece;
      const source = imports.find(item => item.batch === lot.batch && item.sector === lot.sector);
      const decision = { import: source.id, piece: piece.id, root: original.id, processed: true, action: 'complete', result: 'externally_completed', prefix: steps.slice(0, cut) };
      let evidence = decision.prefix.map(step => ({ 'Embalagem': 'packaging' })[step] ?? step);
      const owners = new Map([[piece.id, lot.sector], [original.id, lot.sector]]);
      const damages = int(3);
      for (let n = 0; n < damages; n++) pick([
        () => { piece.active = pick([false, null]); }, () => { piece.status = pick(STATUSES); }, () => { piece.packed = pick(['pending', null]); },
        () => { piece.batch = pick(batches); }, () => { piece.done = piece.done.filter(() => chance(0.6)); }, () => { piece.route = route(); },
        () => { decision.processed = pick([false, null]); }, () => { decision.action = 'missing'; }, () => { decision.result = 'already_completed'; },
        () => { decision.prefix = pick([[], null, steps.slice(0, 1 + int(steps.length)), [...steps, 'shipping'], route()]); },
        () => { decision.import = pick(imports).id; }, () => { decision.root = uuid(100 + int(40)); },
        () => { evidence = evidence.filter(() => chance(0.6)); }, () => { owners.set(piece.id, pick([S2, null])); }, () => { owners.set(original.id, pick([S2, null])); },
        () => { original.lot = pick(lots).id; }, () => { original.batch = pick(batches); }, () => { original.route = route(); },
      ])();
      for (const item of new Set([piece, original])) sql.push(`INSERT INTO public.production_pieces VALUES ('${item.id}','${item.lot}','${item.batch}',${lit(item.active)},${lit(item.status)},${lit(item.packed)},${lit(item.stage)},${arr(item.route)},${arr(item.done)})`);
      for (const [id, sector] of owners) if (sector) sql.push(`INSERT INTO private.ws_ownership VALUES ('production_pieces','${id}','${sector}') ON CONFLICT DO NOTHING`);
      sql.push(`INSERT INTO private.external_packaging_decisions VALUES ('${decision.import}','${decision.piece}','${decision.root}',${lit(decision.processed)},'${decision.action}','${decision.result}',${arr(decision.prefix)})`);
      for (const step of evidence) sql.push(`INSERT INTO private.external_packaging_evidence VALUES ('${decision.import}','${decision.piece}',${lit(step)})`);
      if (damages === 0 && source.inserted && source.state === 'completed' && (original === piece || sameRoute)) sure.push({ lot, stage: 'packaging' });
    } else if (kind === 'planned') {
      const steps = ['cut', 'edge', 'drill', 'packaging'].filter(() => chance(0.7)); const stage = steps.length ? pick(steps) : 'cut';
      const piece = { id: uuid(pieceNumber++), active: true, status: pick([null, 'in_progress', 'pending']), stage, route: steps.length ? steps : ['cut'] };
      let owner = lot.sector; const damages = int(3);
      for (let n = 0; n < damages; n++) pick([() => { piece.active = pick([false, null]); }, () => { piece.status = pick(STATUSES); }, () => { piece.stage = pick(STAGES); },
        () => { piece.route = route(); }, () => { owner = pick([S2, null]); }])();
      sql.push(`INSERT INTO public.production_pieces VALUES ('${piece.id}','${lot.id}','${lot.batch}',${lit(piece.active)},${lit(piece.status)},'pending',${lit(piece.stage)},${arr(piece.route)},NULL)`);
      if (owner) sql.push(`INSERT INTO private.ws_ownership VALUES ('production_pieces','${piece.id}','${owner}')`);
      if (damages === 0) sure.push({ lot, stage });
    } else if (kind === 'noise') {
      for (let n = int(4); n > 0; n--) {
        const id = uuid(pieceNumber++);
        sql.push(`INSERT INTO public.production_pieces VALUES ('${id}','${lot.id}','${pick(batches)}',${lit(pick([true, true, false, null]))},${lit(pick(STATUSES))},${lit(pick(['packed', 'pending', null]))},${lit(pick(STAGES))},${arr(route())},${arr(route())})`);
        if (chance(0.8)) sql.push(`INSERT INTO private.ws_ownership VALUES ('production_pieces','${id}','${pick(SECTORS)}')`);
        if (chance(0.5)) { const item = pick(imports); sql.push(`INSERT INTO private.external_packaging_decisions VALUES ('${item.id}','${id}','${chance(0.7) ? id : uuid(100 + int(40))}',${lit(pick([true, true, false]))},${lit(pick(['complete', 'missing']))},${lit(pick(['externally_completed', 'already_completed']))},${arr(route())})`);
          for (const step of ['cut', 'edge', 'packaging', 'shipping'].filter(() => chance(0.5))) sql.push(`INSERT INTO private.external_packaging_evidence VALUES ('${item.id}','${id}','${step}')`); }
      }
    }
    // Origens do acesso direto, em qualquer lote.
    if (chance(0.15)) sql.push(`INSERT INTO public.production_lot_items VALUES ('${lot.id}',${lit(pick(CELLS))},'${pick(SECTORS)}')`);
    if (chance(0.15)) sql.push(`INSERT INTO public.production_routes VALUES ('${lot.id}',${lit(pick(CELLS))},'${pick(SECTORS)}')`);
    if (chance(0.15)) sql.push(`INSERT INTO public.production_stage_readings VALUES ('${lot.id}',${lit(pick([...CELLS, null]))},'${pick(SECTORS)}')`);
    if (chance(0.15)) sql.push(`INSERT INTO public.production_collection_events VALUES ('${chance(0.9) ? lot.id : uuid(60 + int(5))}',${lit(pick(CELLS))},'${pick(SECTORS)}')`);
  }
  for (let n = int(4); n > 0; n--) sql.push(`INSERT INTO public.production_entries VALUES (${lit(pick([uuid(700 + int(6)), null]))},${lit(pick(CELLS))},'${pick(SECTORS)}')`);
  await db.exec(sql.join(';\n'));

  const contexts = [
    { cells: ['Corte'] }, { cells: ['Embalagem', 'Expedição'] }, { cells: ['Borda', 'Furação', 'Corte'], sector: S2 },
    { cells: CELLS.filter(() => chance(0.4)) }, { cells: CELLS.filter(() => chance(0.3)), sector: pick(SECTORS), consult: chance(0.7) },
    { cells: [pick(CELLS), pick(CELLS)], consult: false }, { cells: [] }, chance(0.5) ? { global: true, sector: pick(SECTORS) } : { actor: null },
  ];
  for (const [index, item] of contexts.entries()) { await context(item); await compare(`cenário ${world}, contexto ${index}, semente ${SEED}`); }
  // Um setup sem estrago tem de aparecer para o perfil da etapa certa: garante que os sorteios exercitam os dois ramos.
  for (const { lot, stage } of sure) {
    if (lot.cell !== null && lot.cell.trim() !== '') continue;
    const names = { cut: 'Corte', edge: 'Borda', drill: 'Furação', packaging: 'Embalagem' };
    await context({ cells: [names[stage]], sector: lot.sector });
    const visible = await compare(`cenário ${world}, setup íntegro do lote ${lot.id}`);
    if ((await one(`SELECT (SELECT sector_id::text FROM private.ws_ownership WHERE relation_name='production_lots' AND resource_id='${lot.id}')`)) === lot.sector) {
      assert.ok(visible.includes(lot.id), `setup íntegro deveria ser visível (cenário ${world}, lote ${lot.id})`);
      expectedVisible++;
    }
  }
}
assert.ok(nonEmpty > comparisons / 6, 'os cenários sorteados precisam produzir lotes visíveis com frequência');
assert.ok(expectedVisible > WORLDS / 2, 'os cenários sorteados precisam conter setups íntegros dos dois ramos');
checks += 2;

// 5. Reversão: volta tudo ao que era, duas vezes sem erro; depois reaplica.
await db.exec(rollback);
await db.exec(rollback);
check(md5(await definition(RULE)), OLD_DEFINITION_MD5, 'reversão devolve a definição original');
check(await metadata(RULE), metadataBefore, 'reversão preserva dono, permissões e configuração');
check(await contract(), contractBefore, 'reversão devolve o contrato exato');
check(await valid(), true, 'contrato válido depois da reversão');
check(await one(`SELECT to_regprocedure('${REFERENCE}') IS NULL AND to_regclass('${INDEX}') IS NULL`), true, 'reversão remove a cópia de referência e o índice');
check(await one("SELECT count(*)::int FROM private.file_job_contract_journal_v1 WHERE name='readable_lots_fast_rule_v2'"), 0, 'reversão limpa o diário');
await db.exec(migration);
check(md5(await definition(RULE)), NEW_DEFINITION_MD5, 'reaplicação depois da reversão');
check(await valid(), true, 'contrato válido depois da reaplicação');

// 6. Qualquer versão que não seja a conhecida cancela, sem deixar nada pela metade.
await db.exec(rollback);
await db.exec(`COMMENT ON FUNCTION ${RULE} IS 'x'; ALTER FUNCTION ${RULE} SET work_mem TO '8MB'`);
await assert.rejects(db.exec(migration), /READABLE_LOTS_FAST_RULE_SOURCE_DRIFT/);
await db.exec('ROLLBACK');
check(await one(`SELECT to_regprocedure('${REFERENCE}') IS NULL AND to_regclass('${INDEX}') IS NULL`), true, 'migração recusada não deixa função nem índice');

await db.close();
console.log(JSON.stringify({ ok: true, checks, comparisons, nonEmpty, expectedVisible, worlds: WORLDS, seed: SEED }));
