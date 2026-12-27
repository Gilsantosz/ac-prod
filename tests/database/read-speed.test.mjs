import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

// Prova da migração 20261225210000: as leituras ficam mais rápidas e devolvem o mesmo resultado.
// As funções de acesso e o filtro da Consulta são os da produção (a própria migração confere as
// impressões digitais). A regra antiga e a nova são comparadas em perfis, setores e nomes de
// célula montados e sorteados. Qualquer diferença reprova. A reconciliação dos alertas é
// comparada em tests/alerts/database.mjs, que já monta esse ambiente.
const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8');
const migration = await read('supabase/migrations/20261225210000_read_speed_v1.sql');
const rollback = await read('supabase/rollbacks/20261225210000_read_speed_v1.sql');
const SEED = Number(process.env.LEOFLOW_READ_SPEED_SEED || 20261225);
const FILTERS = Number(process.env.LEOFLOW_READ_SPEED_FILTERS || 4000);

let state = SEED;
const random = () => { state = (state + 0x6D2B79F5) | 0; let t = Math.imul(state ^ (state >>> 15), 1 | state); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = list => list[Math.floor(random() * list.length)];
const chance = value => random() < value;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const lit = value => value === null || value === undefined ? 'NULL' : `'${String(value).replaceAll("'", "''")}'`;
let checks = 0;
const check = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };

const db = new PGlite();
const one = async (sql, args = []) => Object.values((await db.query(sql, args)).rows[0])[0];
const routine = (sql, name, close = '$f$;') => {
  const start = sql.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION ${name.replace('.', '\\.')}\\(`));
  assert.notEqual(start, -1, `${name} ausente`);
  return sql.slice(start, sql.indexOf(close, start) + close.length);
};

try {
  // 1. Acesso por setor e célula: esquema, funções e políticas da produção.
  for (const file of ['read-scope-schema.sql', 'read-scope-runtime-functions.sql', 'read-scope-runtime-views.sql', 'read-scope-policies.sql']) {
    await db.exec(await read(`tests/alerts/fixtures/${file}`));
  }
  const A = id(1), B = id(2), OFF = id(3);
  const ADMIN = id(11), ONE_CELL_SECTOR = id(12), BOTH = id(13), NO_SECTOR = id(14), INACTIVE = id(15);
  await db.exec(`INSERT INTO public.sectors VALUES('${A}',true),('${B}',true),('${OFF}',false);
    INSERT INTO public.profiles VALUES('${ADMIN}','admin',true,'{}'),('${ONE_CELL_SECTOR}','supervisor',true,'{}'),('${BOTH}','supervisor',true,'{}'),('${NO_SECTOR}','operator',true,'{}'),('${INACTIVE}','supervisor',false,'{}');
    INSERT INTO public.sector_profiles VALUES('${ONE_CELL_SECTOR}','${A}'),('${BOTH}','${A}'),('${BOTH}','${B}'),('${BOTH}','${OFF}'),('${INACTIVE}','${A}');
    INSERT INTO public.cells VALUES('${id(21)}','Corte',true),('${id(22)}','Colagem  de Borda',true),('${id(23)}','Corte CS',true),('${id(24)}',' Furação ',true),('${id(25)}','Setor desligado',true),('${id(26)}','Célula inativa',false),('${id(27)}','Sem setor',true),('${id(28)}','Embalagem',true),('${id(29)}','EMBALAGEM',true);
    INSERT INTO public.sector_cells VALUES('${id(21)}','${A}'),('${id(22)}','${A}'),('${id(23)}','${B}'),('${id(24)}','${A}'),('${id(25)}','${OFF}'),('${id(26)}','${A}'),('${id(28)}','${A}'),('${id(29)}','${B}');
    CREATE TABLE public.production_collection_events(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),cell_name text);
    ALTER TABLE public.production_collection_events ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.production_collection_events TO authenticated,anon;
    CREATE POLICY collection_events_scoped_read ON public.production_collection_events FOR SELECT TO authenticated USING (public.profile_can_access_cell(cell_name));`);
  const names = ['Corte', 'corte', '  CORTE ', 'Corte CS', 'Corte  CS', 'Colagem de Borda', 'colagem  de   borda', 'Furação', ' furação', 'Setor desligado', 'Célula inativa', 'Sem setor', 'Embalagem', 'embalagem\t', 'Desconhecida', '', '   ', null];
  for (const name of names) await db.exec(`INSERT INTO public.production_collection_events(cell_name) VALUES(${lit(name)})`);

  // 2. Filtro da Consulta e reconciliação, com o texto vigente na produção.
  const paging = await read('supabase/migrations/20261030024837_leoflow_consultation_paging_v2.sql');
  for (const name of ['private.consultation_fold_v2', 'private.consultation_measures_v2', 'private.consultation_matches_v2']) await db.exec(routine(paging, name));
  await db.exec((await one(`SELECT replace(pg_get_functiondef('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)'::regprocedure),'''mao_amiga'',''gallardo''','''mao_amiga'',''filete_miranda'',''gallardo''')`)));
  await db.exec((await one(`SELECT replace(pg_get_functiondef('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)'::regprocedure),'private.consultation_matches_v2(','private.consultation_matches_before(')`)));
  await db.exec(`SET check_function_bodies=off;
    ALTER TABLE public.alert_logs ADD COLUMN IF NOT EXISTS source text, ADD COLUMN IF NOT EXISTS condition_active boolean;
    CREATE TABLE public.mes_alert_rules(id uuid,active boolean);
    CREATE FUNCTION public.get_lot_route_stage_progress(p_batch_id uuid) RETURNS jsonb LANGUAGE plpgsql SET search_path TO '' AS $$BEGIN RETURN '{}'::jsonb;END$$;
    CREATE FUNCTION private.consultation_authorized_features_v2(p_kind text,p_id uuid,p_after uuid DEFAULT NULL,p_limit integer DEFAULT NULL,p_filters jsonb DEFAULT NULL) RETURNS TABLE(piece_id uuid) LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$BEGIN RETURN;END$$;`);
  await db.exec(routine(await read('supabase/migrations/20261012025941_configurable_mes_alert_rules.sql'), 'public.reconcile_mes_alert_config_batch_v1', '$$;'));

  const actor = async (profile, sector, role = 'authenticated') => db.exec(`RESET ROLE; SELECT set_config('request.jwt.claim.sub',${lit(profile || '')},false),set_config('request.jwt.claim.role',${lit(role)},false),set_config('request.headers',${lit(sector ? JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` }) : '{}')},false); SET ROLE ${role}`);
  const visible = async (profile, sector, role) => {
    await actor(profile, sector, role);
    try { return (await db.query('SELECT id::text FROM public.production_collection_events ORDER BY id')).rows.map(row => row.id); }
    catch (error) { return { denied: error.code }; }
    finally { await db.exec('RESET ROLE'); }
  };
  const people = [ADMIN, ONE_CELL_SECTOR, BOTH, NO_SECTOR, INACTIVE, id(99), null];
  const scenarios = people.flatMap(profile => [A, B, OFF, null, 'invalido'].map(sector => [profile, sector])).concat([[ADMIN, A, 'anon'], [null, null, 'anon']]);
  const photo = async () => { const rows = []; for (const scenario of scenarios) rows.push(await visible(...scenario)); return rows; };
  const contract = () => db.query(`SELECT 'politica' kind,polname::text AS name,pg_get_expr(polqual,polrelid) AS body FROM pg_policy
    UNION ALL SELECT 'funcao',p.oid::regprocedure::text,md5(pg_get_functiondef(p.oid)) FROM pg_proc p WHERE p.pronamespace IN('public'::regnamespace,'private'::regnamespace)
    UNION ALL SELECT 'indice',indexname::text,indexdef FROM pg_indexes WHERE schemaname IN('public','private') ORDER BY 1,2,3`).then(result => result.rows);

  await db.exec('UPDATE private.sector_access_control SET enforced=true');
  const before = await photo();
  assert(before.some(rows => rows.length > 8) && before.some(rows => rows.length > 0 && rows.length < 8) && before.some(rows => rows.length === 0), 'os cenários cobrem tudo, parte e nada');
  await db.exec('UPDATE private.sector_access_control SET enforced=false');
  const legacyBefore = await photo();
  await db.exec('UPDATE private.sector_access_control SET enforced=true');
  const contractBefore = await contract();

  const apply = sql => db.exec(`BEGIN;${sql}\nCOMMIT;`);
  await apply(migration);
  check(await photo(), before, 'mesmos eventos visíveis para cada perfil e setor');
  await db.exec('UPDATE private.sector_access_control SET enforced=false');
  check(await photo(), legacyBefore, 'com a separação por setor desligada, nada muda');
  await db.exec('UPDATE private.sector_access_control SET enforced=true');

  // Só mudam os itens anunciados.
  const contractAfter = await contract();
  const key = row => `${row.kind}|${row.name}`;
  const old = new Map(contractBefore.map(row => [key(row), row.body]));
  const changed = contractAfter.filter(row => old.get(key(row)) !== row.body).map(key).sort();
  check(changed, [
    'funcao|get_lot_route_stage_progress(uuid)',
    'funcao|private.consultation_authorized_features_v2(text,uuid,uuid,integer,jsonb)',
    'funcao|private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)',
    'funcao|reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text)',
    'indice|alert_logs_reconcile_scope_v1_idx',
    'politica|collection_events_scoped_read',
  ], 'só os itens anunciados mudam');
  check(await one(`SELECT array_to_string(proconfig,',') FROM pg_proc WHERE oid='public.get_lot_route_stage_progress(uuid)'::regprocedure`), 'search_path="",work_mem=2MB,hash_mem_multiplier=1', 'ajuste só dentro da função');
  await apply(migration);
  check(await contract(), contractAfter, 'reaplicar não muda nada');

  // 3. Filtro da Consulta: antigo e novo lado a lado, inclusive nos pedidos inválidos.
  const texts = ['Porta Batente', 'Lateral Esquerda', 'Painel Fundo 0123', 'Tamponamento ÓTIMO', ''];
  const piece = () => {
    const body = { piece_name: pick(texts), description: pick([...texts, null]), traceability_code: pick(['LT-1', 'LT-22', null]), order_number: pick(['100', '2001', null]), length: pick([720, 1200, 100.5, null]), width: pick([350, 120, null]), thickness: pick([15, 18, null]) };
    if (chance(0.7)) body.is_replacement = chance(0.3);
    if (chance(0.5)) body._consultation_description_text = 'porta batente lateral';
    if (chance(0.5)) body._consultation_search_text = 'porta 100 lt-1';
    if (chance(0.5)) body._consultation_measures = pick([[720, 350, 15], [1200, 120], []]);
    return body;
  };
  const filter = () => {
    const body = {};
    if (chance(0.9)) body.category = pick(['all', 'all', 'all', 'special', 'large', 'gallardo', 'filete_miranda', 'inexistente']);
    if (chance(0.9)) body.status = pick(['all', 'all', 'pending', 'completed', 'blocked', 'review', 'outro']);
    if (chance(0.9)) body.population = pick(['original', 'original', 'replacement', 'errado']);
    if (chance(0.8)) body.descriptionSearch = pick(['', '', '', '   ', 'porta', 'batente lat', 'nada', 'x'.repeat(241)]);
    if (chance(0.8)) body.search = pick(['', '', '', ' ', '100', 'lt-1 porta', 'zzz']);
    if (chance(0.8)) body.measure = pick([{ completed: [], prefix: null }, { completed: [], prefix: null }, { completed: [] }, null, { completed: [720], prefix: null }, { completed: [], prefix: '72' }, { completed: [], prefix: '' }, { completed: '720' }, 'texto', { completed: [1, 2, 3, 4, 5, 6, 7, 8, 9], prefix: null }, { prefix: null }]);
    if (chance(0.4)) body.routeMode = pick(['required', 'extended']);
    return body;
  };
  await db.exec(`CREATE FUNCTION public.test_matches(p_new boolean,p jsonb,c text[],s text,r boolean,f jsonb) RETURNS text LANGUAGE plpgsql AS $$
    BEGIN RETURN CASE WHEN p_new THEN private.consultation_matches_v2(p,c,s,r,f) ELSE private.consultation_matches_before(p,c,s,r,f) END::text;
    EXCEPTION WHEN OTHERS THEN RETURN SQLSTATE||' '||SQLERRM; END$$`);
  const cases = Array.from({ length: FILTERS }, () => ({ p: piece(), c: pick([[], ['gallardo'], ['painel_grande', 'special'], null]), s: pick(['pending', 'completed', 'blocked', 'unknown', null]), r: pick([true, false, null]), f: filter() }));
  cases.push({ p: piece(), c: [], s: 'pending', r: false, f: null });
  const result = await db.query(`SELECT x.n,public.test_matches(false,x.p,x.c,x.s,x.r,x.f) AS old_value,public.test_matches(true,x.p,x.c,x.s,x.r,x.f) AS new_value
    FROM (SELECT n,v->'p' AS p,CASE WHEN jsonb_typeof(v->'c')='array' THEN ARRAY(SELECT jsonb_array_elements_text(v->'c')) END AS c,v->>'s' AS s,(v->>'r')::boolean AS r,CASE WHEN jsonb_typeof(v->'f')='object' THEN v->'f' END AS f
      FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY t(v,n)) x ORDER BY x.n`, [JSON.stringify(cases)]);
  check(result.rows.filter(row => row.old_value !== row.new_value).slice(0, 3), [], 'mesmo aceite, recusa e erro em cada filtro');
  const kinds = Map.groupBy(result.rows, row => row.new_value);
  assert(kinds.get('true')?.length > 100 && kinds.get('false')?.length > 100 && [...kinds.keys()].some(value => value?.includes('CONSULTATION_FILTER_INVALID')) && [...kinds.keys()].some(value => value?.includes('CONSULTATION_MEASURE_INVALID')), 'os sorteios passam por aceite, recusa e erro');

  await db.exec('DROP FUNCTION public.test_matches(boolean,jsonb,text[],text,boolean,jsonb)');

  // 4. Volta exata ao estado anterior, e nada é trocado se a origem não for a revisada.
  await apply(rollback);
  check(await contract(), contractBefore, 'a reversão devolve o texto anterior');
  check(await photo(), before, 'a reversão devolve os mesmos eventos');
  await apply(rollback);
  check(await contract(), contractBefore, 'reverter de novo não muda nada');
  await db.exec("CREATE OR REPLACE FUNCTION private.sector_readable_cell_keys() RETURNS SETOF text LANGUAGE sql STABLE SECURITY DEFINER SET search_path='pg_catalog' AS $$ SELECT 'outra'::text $$");
  await assert.rejects(apply(migration), /READ_SPEED_HELPER_CHANGED/); checks++;
  await db.exec('ROLLBACK');
  check((await contract()).filter(row => row.name !== 'private.sector_readable_cell_keys()'), contractBefore.filter(row => row.name !== 'private.sector_readable_cell_keys()'), 'origem diferente cancela tudo');
  console.log(JSON.stringify({ passed: true, checks, scenarios: scenarios.length * names.length, filters: cases.length, seed: SEED }));
} catch (error) { console.error(JSON.stringify({ passed: false, checks, message: error.message, code: error.code, where: error.where })); process.exitCode = 1; }
finally { await db.close(); }
