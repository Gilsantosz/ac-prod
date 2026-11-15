// Coleta do código impresso na etiqueta de peça sem etiqueta física
// (MARCENARIA-... / PCP-SEM-ETIQUETA-...): a entrada imediata v3 aceita o
// código inteiro, a decisão encontra a peça e aprova, e a regra de 8 dígitos
// continua igual para todo o resto. Também confere que o parser da tela e a
// função do banco dão a mesma resposta para cada leitura.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { normalizeProductionScanCode } from '../../src/lib/productionScanCode.js';

const engine = process.env.PGLITE_MODULE || new URL('../../node_modules/@electric-sql/pglite/dist/index.js', import.meta.url).href;
const { PGlite } = await import(engine);
const db = new PGlite();
const own = new URL('./fixtures/', import.meta.url);
const repo = new URL('../../', import.meta.url);
const read = (p, r = own) => fs.readFile(new URL(p, r), 'utf8');
const run = (s) => db.exec(s);
const q = (s, p) => db.query(s, p);
let phase = 'init';
let checks = 0;
const ok = (value, message) => { assert.ok(value, message); checks += 1; };
const eq = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };

const MIGRATION = 'supabase/migrations/20261115060000_collection_generated_label_code_v1.sql';
const ROLLBACK = 'supabase/rollbacks/20261115060000_collection_generated_label_code_v1.sql';
const PROD_8_DIGIT_PROSRC_MD5 = 'cae5b6c40b247f61e3f82d69daeccfb1';
const A = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const uid = '00000000-0000-0000-0000-000000000002';
const device = '90000000-0000-0000-0000-000000000001';
const session = '70000000-0000-0000-0000-000000000001';
const JOINERY = 'MARCENARIA-16033-147418-TAMP18-00002704';
const UNLABELLED = 'PCP-SEM-ETIQUETA-15921-146381-REGL-534-1620';
const capturedAt = new Date(Date.now() - 60000).toISOString();
let sequence = 0;
const event = (raw) => {
  sequence += 1;
  return { client_event_id: `GEN-${sequence}`, raw_value: raw, reader_type: 'keyboard_barcode', captured_at_client: capturedAt, device_sequence: sequence, quantity: 1 };
};
const envelope = (events) => ({ operator_session_id: session, source_mode: 'live', events });
const scope = async () => {
  await run('RESET ROLE');
  await q("SELECT set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claim.role','authenticated',true),set_config('request.headers',$2,true)", [uid, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${A}` })]);
  await run('SET LOCAL ROLE authenticated');
};
const immediate = async (events, batch) => (await q('SELECT public.ingest_collection_batch_immediate_v3($1,$2,$3::jsonb) result', [batch, device, JSON.stringify(envelope(events))])).rows[0].result;
const normalize = async (value) => (await q('SELECT public.normalize_collection_scan_code($1) v', [value])).rows[0].v;
const prosrcMd5 = async (sig) => (await q('SELECT md5(prosrc) m FROM pg_proc WHERE oid=$1::regprocedure', [sig])).rows[0].m;

try {
  phase = 'fixture';
  await run(await read('collection-ingress-typed-fixture-schema.sql'));
  await run(await read('collection-ingress-typed-fixture-seed.sql'));
  for (const f of ['20261001135844_sector_profile_grants_editor_v1.sql', '20261001171651_sector_workspace_isolation_v1.sql', '20261001173446_sector_legacy_import_assignment_v1.sql', '20261002130410_sector_workspace_review_guards.sql']) await run(await read(`supabase/migrations/${f}`, repo));
  for (const h of JSON.parse(await read('tests/quality/fixtures/collection-workspace-read-helpers.json', repo))) await run(h.definition);
  await run(await read('collection-ingress-typed-fixture-functions.sql'));
  await run(await read('collection-ingress-typed-types.sql'));
  await run(await read('collection-ingress-typed-race-point-core.sql'));
  await run(await read('collection-ingress-typed-public-wrapper-candidate.sql'));
  await run(await read('collection-ingress-typed-immediate-candidate.sql'));
  await run(await read('collection-ingress-typed-fixture-triggers.sql'));
  await run('GRANT USAGE ON SCHEMA public,private,auth TO authenticated,service_role;GRANT ALL ON ALL TABLES IN SCHEMA public TO authenticated,service_role;GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public,auth,private TO authenticated,service_role;REVOKE ALL ON FUNCTION private.ingest_collection_batch_core_v4(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;');

  // Peças sem etiqueta física no mesmo lote/setor da peça 00000001.
  for (const code of [JOINERY, UNLABELLED]) {
    await run(`INSERT INTO public.production_pieces(id,lot_id,piece_uid,traceability_code,piece_name,current_stage,route_steps,completed_steps,status,production_order_id)
      SELECT md5('generated:${code}')::uuid,lot_id,'${code}','${code}','Gerada ${code}',current_stage,route_steps,completed_steps,status,production_order_id
      FROM public.production_pieces WHERE piece_uid='00000001'`);
    await run(`INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
      SELECT relation_name,md5('generated:${code}')::uuid::text,sector_id,source FROM private.ws_ownership
      WHERE relation_name='production_pieces' AND resource_id=(SELECT id::text FROM public.production_pieces WHERE piece_uid='00000001')
      ON CONFLICT DO NOTHING`);
  }

  phase = 'before migration';
  eq(await prosrcMd5('public.normalize_collection_scan_code(text)'), PROD_8_DIGIT_PROSRC_MD5, 'fixture parte da função de produção');
  eq(await normalize(JOINERY), null, 'antes da migração o código gerado é recusado');
  const coreBefore = await prosrcMd5('private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)');
  const aclBefore = (await q("SELECT proacl::text a, proconfig::text c, provolatile v, proisstrict s FROM pg_proc WHERE oid='public.normalize_collection_scan_code(text)'::regprocedure")).rows[0];

  phase = 'migration';
  await run(await read(MIGRATION, repo));
  await run(await read(MIGRATION, repo));
  ok(true, 'migração reaplicável');
  eq(await prosrcMd5('private.ingest_collection_batch_core_v4(uuid,uuid,jsonb)'), coreBefore, 'core v4 intacto: selo md5 da liberação imediata continua valendo');
  eq((await q("SELECT proacl::text a, proconfig::text c, provolatile v, proisstrict s FROM pg_proc WHERE oid='public.normalize_collection_scan_code(text)'::regprocedure")).rows[0], aclBefore, 'grants, search_path, IMMUTABLE e STRICT preservados');

  phase = 'contract parity';
  const inputs = [
    '09950001', '00000001', '\u0002ABC-09906655\r\n', '099500011', '0995000', 'ABC', ' ', '',
    JOINERY, JOINERY.toLowerCase(), ` ${JOINERY}\r\n`, `\u0002${JOINERY}\u0003`, UNLABELLED,
    'MARCENARIA-15921-146370-GALZ01-00011762', 'MARCENARIA-14001-780002-830000000001823',
    'PCP-SEM-ETIQUETA-15921-146408-PLEOEDIT-000673-1751',
    'MARCENARIA-16033-147418', 'MARCENARIA-12345678', 'MARCENARIA-', 'MARCENARIA--16033-147418-TAMP18',
    'MARCENARIA-16033-147418-TAMP/18-00002704', `MARCENARIA-16033-147418-${'A'.repeat(60)}`,
    'MOVEL-16033-147418-TAMP18-00002704', 'MX09906655', "MARCENARIA-1-2-3' OR '1'='1",
  ];
  for (const input of inputs) {
    eq(await normalize(input), normalizeProductionScanCode(input) || null, `tela e banco concordam para ${JSON.stringify(input)}`);
  }
  eq(await normalize(` ${JOINERY.toLowerCase()}\r\n`), JOINERY);
  eq(await normalize('09950001'), '09950001');
  eq(await normalize('MARCENARIA-12345678'), null, 'com o prefixo e fora do formato não cai na regra de dígitos');

  phase = 'immediate collection';
  await run('BEGIN');
  await scope();
  const result = await immediate([
    event(JOINERY.toLowerCase()),
    event(`${UNLABELLED}\r\n`),
    event('00000001'),
    event('MARCENARIA-16033-147418'),
    event('MARCENARIA-99999-999999-NAOEXISTE-0001'),
  ], '91000000-0000-0000-0000-000000000001');
  await run('RESET ROLE');
  const rows = result.results;
  eq(rows.length, 5);
  eq(rows[0].error_code ?? null, null, 'código MARCENARIA aceito na entrada');
  eq(rows[0].decision, 'approved', 'peça MARCENARIA aprovada');
  eq(rows[1].decision, 'approved', 'peça PCP-SEM-ETIQUETA aprovada');
  eq(rows[2].decision, 'approved', '8 dígitos segue aprovado');
  eq(rows[3].error_code, 'INVALID_CODE_LENGTH', 'código gerado incompleto recusado na entrada');
  ok(rows[4].error_code == null && rows[4].decision !== 'approved', 'código bem formado sem peça não é aprovado');
  const stored = (await q("SELECT tag_lida FROM public.coletas_producao ORDER BY tag_lida")).rows.map((r) => r.tag_lida);
  ok(stored.includes(JOINERY) && stored.includes(UNLABELLED), 'tag_lida gravada em maiúsculas, sem Enter');
  ok(!stored.includes('MARCENARIA-16033-147418'), 'leitura recusada não grava recibo');
  const approved = (await q(`SELECT p.piece_uid FROM public.production_stage_readings r JOIN public.production_pieces p ON p.id=r.piece_id WHERE r.status='approved' ORDER BY 1`)).rows.map((r) => r.piece_uid);
  eq(approved, ['00000001', JOINERY, UNLABELLED].sort(), 'leituras aprovadas para as peças certas');
  await run('ROLLBACK');

  phase = 'rollback';
  await run(await read(ROLLBACK, repo));
  eq(await prosrcMd5('public.normalize_collection_scan_code(text)'), PROD_8_DIGIT_PROSRC_MD5, 'rollback devolve o corpo exato de produção');
  eq(await normalize(JOINERY), null);
  eq(await normalize('09950001'), '09950001');

  console.log(`collection-generated-label-code: ${checks} checks ok`);
} catch (error) {
  console.error(`collection-generated-label-code failed at ${phase}`);
  throw error;
}
