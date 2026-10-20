import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { verifyReplacementClosures } from './replacement-closure-cases.mjs';
import { verifyConsultationReplacements } from './consultation-replacement-cases.mjs';

// Isolated PostgreSQL execution; no production connection, credentials or business data.
const db = new PGlite();
const repoRoot = new URL('../../', import.meta.url);
const fixtures = new URL('./fixtures/', import.meta.url);
const read = path => readFile(new URL(path, repoRoot), 'utf8');
const fixture = name => readFile(new URL(`${name}.sql`, fixtures), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const ACTOR = id(900), DENIED = id(901), OTHER = id(902), NO_GRANT = id(903), ALT_ACTOR = id(904);
const LSM = id(1), CS = id(2), BATCH = id(101), OTHER_BATCH = id(102);
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };
const ok = (actual, message) => { assert.ok(actual, message); checks += 1; };
const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0]?.value;
const owner = async () => { await db.exec('RESET ROLE'); };
const actor = async (uid = ACTOR, sector = LSM) => {
  await owner();
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('test.sector',$2,false),set_config('request.headers',$3,false)",
    [uid || '', sector || '', JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
  await db.exec('SET ROLE authenticated');
};
const rpc = (name, args = []) => scalar(`SELECT public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args);
const csv = (barcodes, lot = 'TEST-15924', order = 'TEST-146377') => [
  'Lote (Número)\tPedido (Número)\tCódigo de barras\tCliente\tItem\tDescrição\tEntrada\tQuantidade',
  ...barcodes.map(code => [lot, order, code, 'CLIENTE SINTETICO', '', 'PECA TESTE', '', '1,0000'].join('\t')),
].join('\r\n');
const mapping = { lot: 0, order: 1, identifier: 2, machining: 4, quantity: 7 };
const mappedCsv = (family, rows) => csv(rows.map(row => row.code), family.lotCode, family.orderCode).split('\r\n').map((line, i) => {
  if (i === 0) return line;
  const cells = line.split('\t'); cells[4] = rows[i - 1].item;
  if (rows[i - 1].order !== undefined) cells[1] = rows[i - 1].order;
  return cells.join('\t');
}).join('\r\n');
const preview = (batch, barcodes, name = 'pendencias.csv', options = {}) => rpc('preview_external_packaging_v1', [
  batch, name, Buffer.from(options.text || csv(barcodes, options.lot, options.order), 'utf8').toString('base64'), JSON.stringify(options.mapping || mapping),
]);
const denied = async (promise, pattern = /permission|forbidden|denied|permiss|setor|sector|AUTH_REQUIRED/i) => {
  await assert.rejects(promise, error => error.code === '42501' || pattern.test(error.message)); checks += 1;
};
const summary = response => response?.summary || response;
const importId = response => response?.id || response?.import_id || summary(response)?.id;
const userScalar = async (sql, params = []) => { await actor(); return scalar(sql, params); };
const ownerScalar = async (sql, params = []) => { await owner(); return scalar(sql, params); };
const noBusinessFacts = async () => ({
  readings: await ownerScalar('SELECT count(*)::int AS value FROM public.production_stage_readings'),
  entries: await ownerScalar('SELECT count(*)::int AS value FROM public.production_entries'),
});
const finish = async (externalId, maxChunks = 20) => {
  let last;
  for (let i = 0; i < maxChunks; i += 1) {
    await actor();
    last = await rpc('apply_external_packaging_chunk_v1', [externalId]);
    if (summary(last)?.state === 'completed' || summary(last)?.state === 'conflict' || last?.done === true) return last;
    const state = await ownerScalar('SELECT state AS value FROM private.external_packaging_imports WHERE id=$1', [externalId]);
    if (state !== 'applying') return last;
  }
  throw new Error(`Import did not settle within ${maxChunks} chunks`);
};

async function assertUnsafeList(batch, barcodes, label, options = {}) {
  await actor();
  const result = await preview(batch, barcodes, `${label}.csv`, options);
  same(summary(result).can_apply, false, `${label}: complement application is blocked`);
  ok(Number(summary(result).invalid_count || 0) + Number(summary(result).conflict_count || 0) > 0 || (summary(result).errors || []).length > 0,
    `${label}: concrete validation reason is exposed`);
  const stateBefore = await ownerScalar('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) AS value FROM public.production_pieces p');
  await actor();
  await assert.rejects(rpc('confirm_external_packaging_v1', [importId(result), options.lot || 'TEST-15924'])); checks += 1;
  same(await ownerScalar('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) AS value FROM public.production_pieces p'), stateBefore,
    `${label}: no piece changes after failed confirmation`);
}

async function own(relation, resource, sector) {
  await db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES($1,$2,$3) ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id', [relation, resource, sector]);
}

async function seedFamily(batch, sector, number, count, firstPiece) {
  const order = id(number + 1000), lot = id(number + 2000);
  const lotCode = number === 101 ? 'TEST-15924' : `TEST-${number}`;
  const orderCode = number === 101 ? 'TEST-146377' : `TEST-ORDER-${number}`;
  await db.query('INSERT INTO public.production_orders(id,order_code,order_number,status) VALUES($1,$2,$2,$3)', [order, orderCode, 'in_production']);
  await db.query('INSERT INTO public.production_lots(id,order_id,production_order_id,lot_code,general_lot_code,status,pcp_import_batch_id) VALUES($1,$2,$2,$3,$3,$4,$5)', [lot, order, lotCode, 'in_progress', batch]);
  await db.query('INSERT INTO public.promob_import_batches(id,general_lot_code,status) VALUES($1,$2,$3)', [batch, lotCode, 'completed']);
  await own('production_orders', order, sector); await own('production_lots', lot, sector); await own('promob_import_batches', batch, sector);
  const pieces = [];
  for (let i = 0; i < count; i += 1) {
    const piece = id(firstPiece + i);
    const barcode = `${String(number).padStart(6, '0')}000000750${String(i).padStart(4, '0')}00000002`;
    pieces.push({ id: piece, barcode, machining: `MACHINING-${i}` });
  }
  await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,completed_steps,status,current_stage,is_active,requires_cut,requires_edge,requires_packaging)
    SELECT x.id,x.barcode,x.barcode,x.machining,'PECA SINTETICA',$2,$3,$4,$5,$6,ARRAY['cut','edge','packaging','shipping'],'{}','planned','cut',true,true,true,true
    FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,barcode text,machining text)`, [JSON.stringify(pieces), lot, order, batch, lotCode, orderCode]);
  await db.query(`INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id)
    SELECT 'production_pieces',x.id,$2 FROM jsonb_to_recordset($1::jsonb) AS x(id uuid) ON CONFLICT DO NOTHING`, [JSON.stringify(pieces), sector]);
  await db.query(`INSERT INTO public.pcp_import_rows(batch_id,row_number,barcode_normalized,normalized_payload)
    SELECT $2,x.ordinality::integer,x.item->>'barcode',jsonb_build_object('pieceCode',x.item->>'machining','pieceName','PECA SINTETICA')
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(item,ordinality)`, [JSON.stringify(pieces), batch]);
  return { batch, sector, order, lot, lotCode, orderCode, pieces };
}

async function setup() {
  await db.exec(await fixture('schema'));
  await db.exec(`CREATE TABLE private.test_hidden_lots(profile_id uuid,lot_id uuid);
    CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$
      SELECT id FROM sector_workspace.production_lots
      WHERE NOT EXISTS(SELECT 1 FROM private.test_hidden_lots h WHERE h.profile_id=auth.uid() AND h.lot_id=production_lots.id)
    $$`);
  for (const name of ['normalize_route_step_code', 'enforce_piece_route_state', 'sync_pcp_batch_progress_from_piece', 'request_piece_replacement_impl', 'request_piece_replacement', 'production_piece_accounting_for_scope']) await db.exec(await fixture(name));
  const expected = { enforce_piece_route_state: '4da1909b9e1964d5ab10a22461e39827', sync_pcp_batch_progress_from_piece: '8706873317b0d09c9e7778bb901f21dc', request_piece_replacement_impl: 'b3b01b1031f307ffaf5165564debb857' };
  for (const [name, hash] of Object.entries(expected)) same(await scalar('SELECT md5(pg_get_functiondef(oid)) AS value FROM pg_proc WHERE proname=$1', [name]), hash, `${name}: exact production baseline`);
  await db.query('INSERT INTO public.sectors(id,name) VALUES($1,$2),($3,$4)', [LSM, 'LSM', CS, 'CS']);
  for (const [uid, role, flags] of [[ACTOR, 'manager', { view_order_consultation: true, manage_external_packaging: true }], [DENIED, 'operator', { view_order_consultation: true, manage_external_packaging: false }], [OTHER, 'manager', { view_order_consultation: true, manage_external_packaging: true }], [NO_GRANT, 'manager', { view_order_consultation: true }], [ALT_ACTOR, 'manager', { view_order_consultation: true, manage_external_packaging: true }]]) {
    await db.query('INSERT INTO auth.users(id) VALUES($1)', [uid]);
    await db.query('INSERT INTO public.profiles(id,role,active,permissions) VALUES($1,$2,true,$3)', [uid, role, JSON.stringify(flags)]);
  }
  await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2),($3,$2),($4,$5)', [ACTOR, LSM, DENIED, OTHER, CS]);
  await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2)', [NO_GRANT, LSM]);
  await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2)', [ALT_ACTOR, LSM]);
  const main = await seedFamily(BATCH, LSM, 101, 6, 301);
  const foreign = await seedFamily(OTHER_BATCH, CS, 102, 2, 401);
  await db.exec(`CREATE TRIGGER trg_enforce_piece_route_state BEFORE UPDATE OF completed_steps,current_stage,status,replacement_status ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION public.enforce_piece_route_state();
    CREATE TRIGGER sync_pcp_batch_progress AFTER UPDATE OF completed_steps,status,pcp_import_batch_id,route_steps ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION public.sync_pcp_batch_progress_from_piece();
    CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
    CREATE TRIGGER ws_sector_write_guard BEFORE INSERT OR UPDATE OR DELETE ON public.replacement_orders FOR EACH ROW EXECUTE FUNCTION private.ws_guard_write();
    GRANT SELECT ON private.test_hidden_lots TO authenticated;`);
  const migrations = (await readdir(new URL('supabase/migrations/', repoRoot))).filter(name => name.endsWith('_external_packaging_missing_list.sql')).sort();
  const migrationPath = process.env.EXTERNAL_PACKAGING_MIGRATION || `supabase/migrations/${migrations.at(-1)}`;
  const migration = await read(migrationPath);
  assert.ok(migration.trim(), 'External packaging migration must be written before running this harness');
  await db.exec(migration);
  const privacyMigrations = (await readdir(new URL('supabase/migrations/', repoRoot))).filter(name => name.endsWith('_external_packaging_draft_privacy.sql')).sort();
  for (const name of privacyMigrations) await db.exec(await read(`supabase/migrations/${name}`));
  const matchingMigrations = (await readdir(new URL('supabase/migrations/', repoRoot))).filter(name => name.endsWith('_external_packaging_optional_barcode.sql')).sort();
  let oldPlannerPreview;
  if (matchingMigrations.length > 0) {
    await actor(); oldPlannerPreview = await preview(BATCH, [main.pieces[0].barcode], 'preview-before-matching-upgrade.csv');
    await owner();
  }
  for (const name of matchingMigrations) await db.exec(await read(`supabase/migrations/${name}`));
  const selectionBaseline = (await db.query("SELECT pg_get_functiondef(oid) definition,proacl::text acl FROM pg_proc WHERE oid='private.external_packaging_get(uuid,integer)'::regprocedure")).rows[0];
  const selectionMigrations = (await readdir(new URL('supabase/migrations/', repoRoot))).filter(name => name.endsWith('_external_packaging_missing_selection.sql')).sort();
  for (const name of selectionMigrations) await db.exec(await read(`supabase/migrations/${name}`));
  return { main, foreign, migrationPath, privacyMigrations, matchingMigrations, selectionMigrations, selectionBaseline, oldPlannerPreview };
}

async function verifyMissingSelection(selectionMigrations, baseline) {
  if (!selectionMigrations.length) return;
  const name = selectionMigrations.at(-1);
  await owner();
  const metadata = async () => (await db.query("SELECT pg_get_functiondef(oid) definition,proacl::text acl,md5(pg_get_functiondef(oid)) hash FROM pg_proc WHERE oid='private.external_packaging_get(uuid,integer)'::regprocedure")).rows[0];
  const upgraded = await metadata();
  same(upgraded.acl, baseline.acl, 'complete missing-selection read upgrade preserves the exact private ACL');
  same(await scalar("SELECT has_function_privilege('anon','private.external_packaging_get(uuid,integer)','EXECUTE') value"), false, 'anonymous callers cannot execute the upgraded read function');
  await assert.rejects(db.exec(await read(`supabase/migrations/${name}`)), /SOURCE_DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  same(await metadata(), upgraded, 'refused repeated migration preserves the reviewed function and its ACL');

  // This fixture deliberately exceeds the RPC's 100-row detail page without
  // running the separate 2,500-piece operational/throughput scenario.
  const family = await seedFamily(id(130), LSM, 130, 160, 50000);
  await actor();
  same((await rpc('get_external_packaging_v1', [family.batch, 0])).selection, null, 'no import yields no printable missing selection');
  const p = await preview(family.batch, family.pieces.slice(0, 155).map(piece => piece.barcode), '155-missing-read-only.csv', { lot: family.lotCode, order: family.orderCode });
  const expectedIds = family.pieces.slice(0, 155).map(piece => piece.id).sort();
  same(Number(summary(p).missing_count), 155, 'read contract fixture contains 155 genuine planned missing decisions');
  await owner();
  const retained = async () => scalar(`SELECT jsonb_build_object(
    'imports',(SELECT jsonb_agg(to_jsonb(i) ORDER BY id) FROM private.external_packaging_imports i),
    'decisions',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM private.external_packaging_decisions d),
    'evidence',(SELECT jsonb_agg(to_jsonb(e) ORDER BY import_id,piece_id,step_code) FROM private.external_packaging_evidence e),
    'pieces',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p),
    'replacements',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM public.replacement_orders r),
    'readings',(SELECT count(*) FROM public.production_stage_readings),
    'entries',(SELECT count(*) FROM public.production_entries)) value`);
  const beforeReads = await retained();
  await actor();
  const first = await rpc('get_external_packaging_v1', [family.batch, 0]);
  const second = await rpc('get_external_packaging_v1', [family.batch, 100]);
  const beyond = await rpc('get_external_packaging_v1', [family.batch, 200]);
  same(first.selection.import_id, importId(p), 'selection identifies the same private preview as latest');
  same(first.selection.state, 'preview', 'preview selection is explicitly identified before any confirmation');
  same(first.selection.missing_piece_ids, expectedIds, 'all 155 missing piece IDs are returned independently of detail pagination');
  same(first.selection.missing_root_piece_ids, expectedIds, 'all 155 root IDs are preserved separately for document projection');
  same(Number(first.selection.missing_count), 155, 'full selection retains the source summary count');
  same(first.rows.length, 100, 'detailed missing rows remain bounded to 100');
  same(first.has_more, true, 'first detailed page explicitly reports remaining rows');
  same(second.rows.length, 55, 'second detail page contains exactly the remaining 55');
  same(second.has_more, false, 'final detail page has no unreported remainder');
  same(second.selection, first.selection, 'offset 100 does not change the complete printable selection');
  same(beyond.rows, [], 'past-last detail page is empty');
  same(beyond.selection, first.selection, 'empty detail page still carries the full verified selection');
  await actor(ALT_ACTOR);
  same((await rpc('get_external_packaging_v1', [family.batch, 0])).selection, null, 'another mutation-authorized user cannot see an unconfirmed private selection');
  await actor(DENIED);
  same((await rpc('get_external_packaging_v1', [family.batch, 0])).selection, null, 'view-only user cannot see an unconfirmed private selection');
  await actor(OTHER, CS);
  await denied(rpc('get_external_packaging_v1', [family.batch, 0]));
  await actor(null);
  await denied(rpc('get_external_packaging_v1', [family.batch, 0]));
  await owner();
  same(await retained(), beforeReads, 'reading all selection pages and denied scopes changes no CSV, decisions, evidence, pieces, replacements or production facts');

  const rollbackPath = `supabase/rollbacks/${name}`;
  await db.exec(await read(rollbackPath));
  await db.exec(await read(rollbackPath));
  same((await metadata()).definition, baseline.definition, 'selection rollback restores the exact original get definition and is idempotent');
  same((await metadata()).acl, baseline.acl, 'selection rollback preserves the original private execution ACL');
  same(await retained(), beforeReads, 'selection rollback retains original file bytes, every decision and all business/audit state');
  await db.exec('REVOKE EXECUTE ON FUNCTION private.external_packaging_get(uuid,integer) FROM authenticated');
  const driftedAcl = (await metadata()).acl;
  await assert.rejects(db.exec(await read(`supabase/migrations/${name}`)), /ACL_DRIFT|ACL_CHANGED/); checks += 1;
  await db.exec('ROLLBACK');
  same((await metadata()).acl, driftedAcl, 'migration rejects ACL drift without silently changing permissions');
  await db.exec('GRANT EXECUTE ON FUNCTION private.external_packaging_get(uuid,integer) TO authenticated');
  await db.exec(await read(`supabase/migrations/${name}`));
  same(await metadata(), upgraded, 'reapplying after guarded rollback restores the reviewed source and ACL');
  await db.exec("COMMENT ON FUNCTION private.external_packaging_get(uuid,integer) IS 'Test metadata is not part of pg_get_functiondef'");
  await db.exec("ALTER FUNCTION private.external_packaging_get(uuid,integer) SET statement_timeout TO '9s'");
  const driftedDefinition = await metadata();
  await assert.rejects(db.exec(await read(rollbackPath)), /SOURCE_DRIFT/); checks += 1;
  await db.exec('ROLLBACK');
  same(await metadata(), driftedDefinition, 'guarded rollback refuses to overwrite a subsequently changed read function');
  await db.exec('ALTER FUNCTION private.external_packaging_get(uuid,integer) RESET statement_timeout');
  same(await metadata(), upgraded, 'test-only source drift is removed without changing the reviewed definition');

  // Reader-state fixture only: promote a retained preview header to represent an
  // already accepted import, then add a newer private preview. No apply RPC runs.
  await db.query("UPDATE private.external_packaging_imports SET state='completed',is_active=true,confirmed_at=now(),completed_at=now() WHERE id=$1", [importId(p)]);
  await actor();
  const newer = await preview(family.batch, family.pieces.slice(0, 3).map(piece => piece.barcode), 'new-private-3-missing.csv', { lot: family.lotCode, order: family.orderCode });
  same((await rpc('get_external_packaging_v1', [family.batch, 0])).selection.import_id, importId(newer), 'uploader sees the newest private preview selection');
  await actor(DENIED);
  const accepted = await rpc('get_external_packaging_v1', [family.batch, 0]);
  same(accepted.selection.import_id, importId(p), 'view-only reader sees the accepted file rather than the newer private preview');
  same(accepted.selection.state, 'completed', 'accepted selection retains its explicit completed state');
  same(accepted.selection.missing_piece_ids, expectedIds, 'accepted reader receives all missing IDs, not only the first detail page');
  await actor(ALT_ACTOR);
  same((await rpc('get_external_packaging_v1', [family.batch, 0])).selection.import_id, importId(p), 'another authorized uploader sees accepted selection without inheriting a private preview');
  await actor();
}

async function verifyCleanRollback(migrationPath) {
  const clean = new PGlite();
  try {
    await clean.exec(await fixture('schema'));
    await clean.exec('CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql AS $$SELECT id FROM sector_workspace.production_lots$$;');
    for (const name of ['normalize_route_step_code', 'enforce_piece_route_state', 'sync_pcp_batch_progress_from_piece', 'request_piece_replacement_impl', 'production_piece_accounting_for_scope']) await clean.exec(await fixture(name));
    const signatures = ['enforce_piece_route_state', 'sync_pcp_batch_progress_from_piece', 'request_piece_replacement_impl'];
    const sourcesBefore = (await clean.query('SELECT proname,pg_get_functiondef(oid) definition FROM pg_proc WHERE proname=ANY($1::text[]) ORDER BY proname', [signatures])).rows;
    await clean.exec(await read(migrationPath));
    const plannerBefore = (await clean.query("SELECT pg_get_functiondef(oid) definition,proacl::text acl FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure")).rows[0];
    const matchingFunctionsBefore = (await clean.query("SELECT proname,pg_get_functiondef(oid) definition,proacl::text acl FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname IN('external_packaging_plan','external_packaging_preview','external_packaging_get','external_packaging_apply') ORDER BY proname")).rows;
    const matchingMigrations = (await readdir(new URL('supabase/migrations/', repoRoot))).filter(name => name.endsWith('_external_packaging_optional_barcode.sql')).sort();
    for (const name of matchingMigrations) {
      await clean.exec(await read(`supabase/migrations/${name}`));
      const plannerAfter = (await clean.query("SELECT md5(pg_get_functiondef(oid)) hash,proacl::text acl FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure")).rows[0];
      same(plannerAfter.acl, plannerBefore.acl, 'optional-barcode planner replacement preserves the private ACL');
      same(plannerAfter.hash, '13110fad7f6d8cbd942e87ba5f0c711c', 'optional-barcode planner has the exact reviewed replacement hash');
      await assert.rejects(clean.exec(await read(`supabase/migrations/${name}`)), /BASELINE_CHANGED/); checks += 1;
      await clean.exec('ROLLBACK');
      await clean.exec(await read(`supabase/rollbacks/${name}`));
      await clean.exec(await read(`supabase/rollbacks/${name}`));
      same((await clean.query("SELECT pg_get_functiondef(oid) definition,proacl::text acl FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure")).rows[0], plannerBefore,
        'optional-barcode rollback restores exact planner and ACL, idempotently without audit deletion');
      same((await clean.query("SELECT proname,pg_get_functiondef(oid) definition,proacl::text acl FROM pg_proc WHERE pronamespace='private'::regnamespace AND proname IN('external_packaging_plan','external_packaging_preview','external_packaging_get','external_packaging_apply') ORDER BY proname")).rows, matchingFunctionsBefore,
        'optional-barcode rollback restores exact preview/get definitions and ACLs too');
      same((await clean.query("SELECT count(*)::int value FROM information_schema.columns WHERE table_schema='private' AND table_name='external_packaging_decisions' AND column_name IN('source_description','source_customer')")).rows[0].value, 2,
        'optional-barcode rollback retains both source consistency audit columns');
      same((await clean.query('SELECT count(*)::int value FROM private.external_packaging_imports')).rows[0].value, 0, 'planner rollback retains CSV storage tables');
    }
    const rollback = await read(migrationPath.replace('/migrations/', '/rollbacks/'));
    await clean.exec(rollback); await clean.exec(rollback);
    same((await clean.query('SELECT proname,pg_get_functiondef(oid) definition FROM pg_proc WHERE proname=ANY($1::text[]) ORDER BY proname', [signatures])).rows, sourcesBefore, 'guarded clean rollback restores exact three production function sources, idempotently');
    same((await clean.query("SELECT count(*)::int value FROM pg_class WHERE relnamespace='private'::regnamespace AND relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','external_packaging_context')")).rows[0].value, 4, 'rollback retains every CSV/evidence/audit table');
    same((await clean.query("SELECT has_function_privilege('authenticated','public.preview_external_packaging_v1(uuid,text,text,jsonb)','EXECUTE') value")).rows[0].value, false, 'rollback disables entry points without deleting retained evidence');
  } finally { await clean.close(); }
}

try {
  const { main, foreign, migrationPath, privacyMigrations, matchingMigrations, selectionMigrations, selectionBaseline, oldPlannerPreview } = await setup();
  await verifyMissingSelection(selectionMigrations, selectionBaseline);
  await verifyCleanRollback(migrationPath);
  if (oldPlannerPreview) {
    await actor();
    await assert.rejects(rpc('confirm_external_packaging_v1', [importId(oldPlannerPreview), main.lotCode]), /Gere uma nova prévia/); checks += 1;
    same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence'), 0, 'preview created before matching upgrade cannot apply a changed plan fingerprint');
    same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders'), 0, 'rejecting a stale preview cannot create replacement requests');
  }
  // PGlite 0.3.14 cannot load WIN1252 conversion (standalone convert_from also fails).
  // Verify that production-only boundary with the actual original bytes, read-only.
  const utf8Rows = (await db.query('SELECT row_number,cells FROM private.external_packaging_csv_rows($1)', [Buffer.from(csv(['000000012345678901234567890']), 'utf8')])).rows;
  same(utf8Rows.length, 2, 'server parses UTF8 header and physical record');
  same(utf8Rows[0].cells[2], 'Código de barras', 'server UTF8 parser preserves header accents');
  same(utf8Rows[1].cells[2], '000000012345678901234567890', 'server parser preserves leading zeros and numeric strings beyond JS precision');
  const quoted = 'Lote;Pedido;Código de barras;Descrição;Quantidade\r\nTEST-15924;TEST-146377;00001;"Peça com; separador\nlinha e ""aspas""";1,0000\r\n';
  const quoteRows = (await db.query('SELECT row_number,cells FROM private.external_packaging_csv_rows($1)', [Buffer.from(`\uFEFF${quoted}`, 'utf8')])).rows;
  same(quoteRows.length, 2, 'server parser preserves quoted multiline records');
  same(quoteRows[1].cells[3], 'Peça com; separador\nlinha e "aspas"', 'server parser preserves delimiters/newlines/escaped quotes');
  await actor(); await owner();
  const child = await seedFamily(id(103), LSM, 103, 1, 501);
  await db.query('UPDATE public.production_lots SET pcp_import_batch_id=$1,general_lot_code=$2 WHERE id=$3', [BATCH, main.lotCode, child.lot]);
  await db.query('UPDATE public.production_pieces SET pcp_import_batch_id=$1 WHERE id=$2', [BATCH, child.pieces[0].id]);
  main.pieces.push(...child.pieces);
  await db.query('INSERT INTO private.test_hidden_lots VALUES($1,$2)', [ACTOR, child.lot]);
  await actor();
  await denied(preview(BATCH, [main.pieces[0].barcode]));
  await owner(); await db.exec('DELETE FROM private.test_hidden_lots');
  await actor(DENIED);
  await denied(preview(BATCH, [main.pieces[0].barcode]));
  await actor(NO_GRANT);
  await denied(preview(BATCH, [main.pieces[0].barcode]));
  await owner(); await db.query('UPDATE public.profiles SET active=false WHERE id=$1', [ACTOR]);
  await actor();
  await denied(rpc('get_external_packaging_v1', [BATCH, 0]));
  await owner(); await db.query('UPDATE public.profiles SET active=true WHERE id=$1', [ACTOR]);
  await actor(OTHER, CS);
  await denied(preview(BATCH, [main.pieces[0].barcode]));
  await actor(ACTOR, LSM);
  await denied(preview(foreign.batch, [foreign.pieces[0].barcode], 'foreign.csv', { lot: foreign.lotCode, order: foreign.orderCode }));
  await denied(scalar('SELECT count(*) AS value FROM private.external_packaging_imports'));
  await owner();
  await db.query(`INSERT INTO public.production_stage_readings(id,lot_id,piece_id,tag_value,step_name,status,user_id)
    VALUES($1,$2,$3,$4,'cut','approved',$5)`, [id(701), main.lot, main.pieces[1].id, main.pieces[1].barcode, ACTOR]);
  await own('production_stage_readings', id(701), LSM);
  await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut'],status='in_progress' WHERE id=$1", [main.pieces[1].id]);
  await actor();
  const initial = await rpc('get_external_packaging_v1', [BATCH, 0]);
  ok(initial, 'authorized lot consultation returns reconciliation state');
  const factsBefore = await noBusinessFacts();
  const piecesBefore = await ownerScalar('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) AS value FROM public.production_pieces p');
  await assertUnsafeList(BATCH, ['000UNKNOWN000'], 'unknown-identifier');
  await assertUnsafeList(BATCH, [main.pieces[0].barcode, main.pieces[0].barcode], 'duplicate-identifier');
  await assertUnsafeList(BATCH, ['MACHINING-0'], 'machining-is-not-physical');
  await assertUnsafeList(BATCH, [main.pieces[0].barcode], 'wrong-lot', { lot: 'OTHER-LOT' });
  await assertUnsafeList(BATCH, [main.pieces[0].barcode], 'wrong-order', { order: 'OTHER-ORDER' });
  await actor(); await owner();
  await db.query("INSERT INTO public.quality_nonconformities(id,piece_id,status) VALUES($1,$2,'open')", [id(702), main.pieces[2].id]);
  await assertUnsafeList(BATCH, [main.pieces[0].barcode], 'open-quality-block');
  await owner(); await db.query('DELETE FROM public.quality_nonconformities WHERE id=$1', [id(702)]);
  await actor();
  const p = await preview(BATCH, [main.pieces[0].barcode]);
  same(summary(p).can_apply, true, 'valid complete missing list can be confirmed');
  same(Number(summary(p).missing_count), 1, 'exact long physical barcode identifies one missing piece');
  same(Number(summary(p).completion_count), main.pieces.length - 1, 'all remaining roots are completion candidates');
  same(await ownerScalar('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) AS value FROM public.production_pieces p'), piecesBefore, 'all previews are operationally read-only');
  same(await noBusinessFacts(), factsBefore, 'previews do not fabricate production facts');
  await actor(ALT_ACTOR);
  await denied(rpc('confirm_external_packaging_v1', [importId(p), main.lotCode]));
  await denied(rpc('get_external_packaging_file_v1', [importId(p)]));
  const foreignDraftView = await rpc('get_external_packaging_v1', [BATCH, 0]);
  same(foreignDraftView.latest, null, 'another authorized actor does not inherit a private unconfirmed preview');
  if (selectionMigrations.length) same(foreignDraftView.selection, null, 'full missing ID selection does not leak a private preview');
  await actor();
  const ownDraftDownload = await rpc('get_external_packaging_file_v1', [importId(p)]);
  same(Buffer.from(ownDraftDownload.file_base64, 'base64').toString('utf8'), csv([main.pieces[0].barcode]), 'uploader can recover own unconfirmed original');
  await assert.rejects(rpc('confirm_external_packaging_v1', [importId(p), 'WRONG-LOT'])); checks += 1;
  await rpc('confirm_external_packaging_v1', [importId(p), main.lotCode]);
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence'), 0, 'confirmation alone does not claim any stage');
  const complete = await finish(importId(p));
  same(summary(complete).state, 'completed', 'one chunk completes small selected lot');
  same(Number(summary(complete).processed), main.pieces.length, 'all root decisions accounted');
  same(await noBusinessFacts(), factsBefore, 'completion and replacement request never insert synthetic productivity');
  same(await ownerScalar("SELECT completed_steps AS value FROM public.production_pieces WHERE id=$1", [main.pieces[1].id]), ['cut', 'edge', 'packaging'], 'real cut plus external prefix, without shipping completion');
  same(await ownerScalar("SELECT current_stage AS value FROM public.production_pieces WHERE id=$1", [main.pieces[1].id]), 'shipping', 'expedition remains pending');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE step_code='shipping'"), 0, 'no shipping evidence inferred from packaging');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE proven AND step_code<>'packaging'"), 0, 'only packaging is directly proven; prior steps carry inferred provenance');
  await actor(); await owner();
  await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut'],current_stage='completed' WHERE id=$1", [main.pieces[1].id]);
  same(await ownerScalar('SELECT completed_steps AS value FROM public.production_pieces WHERE id=$1', [main.pieces[1].id]), ['cut', 'edge', 'packaging'], 'later canonical updates preserve external evidence alongside real readings');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [main.pieces[0].id]), 1, 'missing original produces one requested replacement');
  same(await ownerScalar('SELECT status AS value FROM public.replacement_orders WHERE original_piece_id=$1', [main.pieces[0].id]), 'requested', 'automatic request does not bypass approval');
  same(await ownerScalar('SELECT completed_steps AS value FROM public.production_pieces WHERE id=$1', [main.pieces[0].id]), [], 'missing original remains uncompleted');
  const bytes = await ownerScalar('SELECT encode(file_bytes,\'base64\') AS value FROM private.external_packaging_imports WHERE id=$1', [importId(p)]);
  same(Buffer.from(bytes, 'base64').toString('utf8'), csv([main.pieces[0].barcode]), 'exact original CSV bytes are retained');
  await actor();
  const repeated = await preview(BATCH, [main.pieces[0].barcode]);
  same(importId(repeated), importId(p), 'reuploading accepted bytes reuses same import');
  same(summary(await rpc('apply_external_packaging_chunk_v1', [importId(p)])).state, 'completed', 'replaying completed chunk is idempotent');
  await owner();
  same(await scalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [main.pieces[0].id]), 1, 'idempotent replays do not create another request');
  await actor();
  const newer = await preview(BATCH, [main.pieces[0].barcode], 'pendencias-nova-consulta.csv', { text: `${csv([main.pieces[0].barcode])}\r\n` });
  ok(importId(newer) !== importId(p), 'new bytes create a separate durable consultation version');
  same(summary(newer).can_apply, true, 'same still-missing piece can be reconciled by a later complete list');
  await rpc('confirm_external_packaging_v1', [importId(newer), main.lotCode]);
  await finish(importId(newer));
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [main.pieces[0].id]), 1, 'later CSV reuses the existing replacement request');
  same(await ownerScalar('SELECT id::text AS value FROM private.external_packaging_imports WHERE batch_id=$1 AND is_active', [BATCH]), importId(newer), 'latest accepted file becomes the active consultation');
  same(await ownerScalar('SELECT encode(file_bytes,\'base64\') AS value FROM private.external_packaging_imports WHERE id=$1', [importId(p)]), bytes, 'superseded original file remains preserved');
  await actor(DENIED);
  const view = await rpc('get_external_packaging_v1', [BATCH, 0]);
  same(view.can_mutate, false, 'consultation-only role cannot mutate reconciliation');
  same(view.active.id, importId(newer), 'consultation-only role can read the accepted persistent file');
  same(view.rows.length, 1, 'lot consultation lists the exact still-missing piece');
  same(view.rows[0].traceability_code, main.pieces[0].barcode, 'display preserves long physical barcode exactly');
  if (selectionMigrations.length) same(view.selection.missing_piece_ids, [main.pieces[0].id], 'real completed reconciliation projects exactly its still-missing piece into consultation documents');
  const download = await rpc('get_external_packaging_file_v1', [importId(p)]);
  same(Buffer.from(download.file_base64, 'base64').toString('utf8'), csv([main.pieces[0].barcode]), 'prior accepted original can be recovered without changing it');
  await assertUnsafeList(BATCH, [main.pieces[1].barcode], 'cannot-reopen-externally-packaged');
  await actor(); await owner();
  const replacement = await seedFamily(id(105), LSM, 105, 2, 601);
  const leaf = id(650), activeOrder = id(651);
  await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,completed_steps,status,current_stage,is_active,is_replacement,original_piece_id,replacement_status)
    SELECT $1,piece_uid||'.REP.TEST',traceability_code||'.REP.TEST',traceability_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,'{}','in_progress','cut',true,true,id,'in_production' FROM public.production_pieces WHERE id=$2`, [leaf, replacement.pieces[0].id]);
  await db.query(`INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,reason,status,lot_id,production_order_id,replacement_code,route_steps)
    VALUES($1,$2,$3,'Reposição existente','released',$4,$5,'REP-EXISTING',ARRAY['cut','edge','packaging','shipping'])`, [activeOrder, replacement.pieces[0].id, leaf, replacement.lot, replacement.order]);
  await db.query("INSERT INTO public.production_tags(id,lot_id,piece_id,tag_value,active) VALUES($1,$2,$3,$4,true)", [id(652), replacement.lot, leaf, replacement.pieces[0].barcode]);
  await own('production_tags', id(652), LSM);
  await actor();
  const rp = await preview(replacement.batch, [replacement.pieces[0].barcode], 'replacement-list.csv', { lot: replacement.lotCode, order: replacement.orderCode });
  same(summary(rp).can_apply, true, 'original barcode and active replacement tag resolve to one root/leaf');
  same(Number(summary(rp).missing_count), 1, 'replacement chain is not counted twice');
  if (selectionMigrations.length) {
    const replacementSelection = (await rpc('get_external_packaging_v1', [replacement.batch, 0])).selection;
    same(replacementSelection.missing_piece_ids, [leaf], 'printable selection carries current replacement leaf separately from the original root');
    same(replacementSelection.missing_root_piece_ids, [replacement.pieces[0].id], 'root projection still locates the original lot record for a replacement leaf');
  }
  await rpc('confirm_external_packaging_v1', [importId(rp), replacement.lotCode]);
  await finish(importId(rp));
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [leaf]), 0, 'incoming active replacement does not spawn a replacement of the replacement');
  same(await ownerScalar('SELECT replacement_order_id::text AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action=\'missing\'', [importId(rp)]), activeOrder, 'missing replacement reuses its existing incoming order');
  await actor();
  const replacementFallback = await preview(replacement.batch, ['99999999999999999999'], 'replacement-changed-code.csv', {
    text: mappedCsv(replacement, [{ code: '99999999999999999999', item: 'MACHINING-0' }]),
  });
  same(summary(replacementFallback).can_apply, true, 'changed Promob barcode resolves replacement leaf using original machining code');
  same(await ownerScalar('SELECT piece_id::text AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action=\'missing\'', [importId(replacementFallback)]), leaf, 'root machining fallback resolves current replacement leaf');
  await actor();
  await rpc('confirm_external_packaging_v1', [importId(replacementFallback), replacement.lotCode]);
  await finish(importId(replacementFallback));
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [leaf]), 0, 'changed-code replacement reconciliation still reuses incoming order');
  await actor(); await owner();
  const changedBarcode = await seedFamily(id(111), LSM, 111, 4, 15001);
  await db.query("UPDATE public.production_pieces SET piece_code='BASE.0001' WHERE id=ANY($1::uuid[])", [[changedBarcode.pieces[0].id, changedBarcode.pieces[3].id]]);
  await db.query("UPDATE public.production_pieces SET piece_code='BASE.0002' WHERE id=ANY($1::uuid[])", [[changedBarcode.pieces[1].id, changedBarcode.pieces[2].id]]);
  await db.query("UPDATE public.production_pieces SET order_number='ANOTHER-ORDER' WHERE id=$1", [changedBarcode.pieces[3].id]);
  const badCode = '999999999999999999999999999';
  await actor();
  const fallbackPreview = await preview(changedBarcode.batch, [badCode], 'changed-promob-code.csv', { text: mappedCsv(changedBarcode, [{ code: badCode, item: 'BASE.0001' }]) });
  same(summary(fallbackPreview).can_apply, true, 'changed barcode can resolve by exact selected lot plus order plus unique machining Item');
  same(Number(summary(fallbackPreview).missing_count), 1, 'same Item in another order does not create ambiguous cross-order match');
  same(await ownerScalar('SELECT piece_id::text AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action=\'missing\'', [importId(fallbackPreview)]), changedBarcode.pieces[0].id, 'fallback selects only exact order Item');
  await assertUnsafeList(changedBarcode.batch, [badCode], 'ambiguous-order-item', { lot: changedBarcode.lotCode, text: mappedCsv(changedBarcode, [{ code: badCode, item: 'BASE.0002' }]) });
  await assertUnsafeList(changedBarcode.batch, [badCode], 'no-physical-or-machining-match', { lot: changedBarcode.lotCode, text: mappedCsv(changedBarcode, [{ code: badCode, item: '' }]) });
  await assertUnsafeList(changedBarcode.batch, [badCode, `${badCode}1`], 'two-aliases-one-physical-piece', { lot: changedBarcode.lotCode,
    text: mappedCsv(changedBarcode, [{ code: badCode, item: 'BASE.0001' }, { code: `${badCode}1`, item: 'BASE.0001' }]) });
  await actor();
  await rpc('confirm_external_packaging_v1', [importId(fallbackPreview), changedBarcode.lotCode]);
  await finish(importId(fallbackPreview));
  await actor(DENIED);
  const fallbackView = await rpc('get_external_packaging_v1', [changedBarcode.batch, 0]);
  same(fallbackView.rows[0].source_identifier, badCode, 'persistent consultation preserves original changed Promob barcode');
  same(fallbackView.rows[0].traceability_code, changedBarcode.pieces[0].barcode, 'consultation returns actual LeoFlow physical traceability');
  ok(fallbackView.rows[0].match_method, 'audit exposes how the changed barcode was matched');
  await actor(); await owner();
  // Promob's 12-column missing-list export can omit a physical barcode entirely.
  // These shapes retain the real complete Item/description formats, with synthetic
  // customers and batches; a repeated description deliberately cannot identify a unit.
  const noBarcode = await seedFamily(id(115), LSM, 115, 8, 16001);
  const noBarcodeDescriptions = [
    'CONTRA FRENTE GAVETA 528X108.75X15X108,75MM BRANCO TX',
    'TRAVESSA FRONTAL 870X120X15X120MM BRANCO TX',
    'FUNDO GAVETA 831.6X425X6X425MM OFF WHITE SUAVE',
    'FUNDO 2500X986.5X6X986,5MM OFF WHITE SUAVE',
    'FUNDO 980X639X6X639MM OFF WHITE SUAVE',
    'LATERAL DIREITA 2210X630X15X630MM BRANCO TX',
    'TRAVESSA MARANELLO BORDO 1 LONGO 47.5X1312X18X1312MM CARV DIAN',
  ];
  const noBarcodeItems = ['TRA01.000538836', 'TRA01.000538862', 'FUN01.000232338', 'FUN01.000232339', 'FUN01.000232381', 'LAT01.000736792', 'MAR04.000001942'];
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE ORIGEM SINTETICO' WHERE id=$1", [noBarcode.order]);
  for (const [index, item] of noBarcodeItems.entries()) await db.query('UPDATE public.production_pieces SET piece_code=$1,piece_name=$2,customer_name=NULL WHERE id=$3', [item, noBarcodeDescriptions[index], noBarcode.pieces[index].id]);
  await db.query('UPDATE public.production_pieces SET piece_name=$1 WHERE id=$2', [noBarcodeDescriptions[0], noBarcode.pieces[7].id]);
  const noBarcodeHeader = ['Lote (Número)', 'Pedido (Número)', 'Cliente - Razão social (Cliente)', 'Item', 'Item - Descrição (Item)', 'Entrada (Flag)', 'Quantidade', 'Item - Grupo (Código)', 'Grupo de itens - Descrição (Grupo Item)', 'Item - Subgrupo (Código)', 'Subgrupo de itens - Descrição (Sub Grupo)', 'ETIQINT.STATUS_ETIQ'];
  const noBarcodeMapping = { identifier: -1, lot: 0, order: 1, customer: 2, machining: 3, description: 4, quantity: 6 };
  const noBarcodeRows = noBarcodeItems.map((item, index) => [noBarcode.lotCode, noBarcode.orderCode, 'CLIENTE ORIGEM SINTETICO', item, noBarcodeDescriptions[index], '', '1,0000', '180', 'PRODUTO EM PROCESSO', '801', 'PECAS', 'STATUS-NAO-E-BARCODE']);
  const noBarcodeText = rows => [noBarcodeHeader, ...rows].map(row => row.join('\t')).join('\r\n');
  const noBarcodeOptions = rows => ({ lot: noBarcode.lotCode, order: noBarcode.orderCode, text: noBarcodeText(rows), mapping: noBarcodeMapping });
  await actor();
  const noBarcodePreview = await preview(noBarcode.batch, [], 'missing-without-barcode.csv', noBarcodeOptions(noBarcodeRows));
  same(summary(noBarcodePreview).can_apply, true, '7 unique lot/order/complete Item rows need no barcode column');
  same(Number(summary(noBarcodePreview).missing_count), 7, 'blank optional barcodes do not become repeated barcode errors');
  same(Number(summary(noBarcodePreview).compound_match_count), 7, 'every barcode-free row has an explicit order_item match');
  same(Number(summary(noBarcodePreview).completion_count), 1, 'barcode-free complement still covers the whole physical lot');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND source_row IS NOT NULL AND identifier IS NULL", [importId(noBarcodePreview)]), 7, 'identifier -1 never reads the final status column as a barcode');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.production_pieces WHERE pcp_import_batch_id=$1 AND piece_name=$2', [noBarcode.batch, noBarcodeDescriptions[0]]), 2, 'repeated full description demonstrates physical ambiguity despite exact text');
  await actor();
  await assertUnsafeList(noBarcode.batch, [], 'description-cannot-bypass-missing-physical-specification', { ...noBarcodeOptions(noBarcodeRows), mapping: { ...noBarcodeMapping, machining: -1 } });
  for (const [label, field, value] of [
    ['wrong-description', 4, 'PECA DIFERENTE 528X108.75X15X108,75MM BRANCO TX'],
    ['wrong-customer', 2, 'OUTRO CLIENTE'], ['blank-description', 4, ''], ['blank-customer', 2, ''],
    ['missing-both-identities', 3, ''], ['wrong-order-with-same-item', 1, 'ANOTHER-ORDER'],
    ['wrong-lot-with-same-item', 0, 'ANOTHER-LOT'], ['non-unit-quantity', 6, '2,0000'],
  ]) {
    const rows = noBarcodeRows.map(row => [...row]); rows[0][field] = value;
    await assertUnsafeList(noBarcode.batch, [], label, noBarcodeOptions(rows));
  }
  await assertUnsafeList(noBarcode.batch, [], 'duplicate-barcode-free-item', noBarcodeOptions([noBarcodeRows[0], noBarcodeRows[0]]));
  await owner();
  await db.query('UPDATE public.production_pieces SET piece_code=$1 WHERE id=$2', [noBarcodeItems[0], noBarcode.pieces[7].id]);
  await assertUnsafeList(noBarcode.batch, [], 'ambiguous-complete-item-despite-same-description', noBarcodeOptions([noBarcodeRows[0]]));
  await owner(); await db.query("UPDATE public.production_pieces SET piece_code='MACHINING-7' WHERE id=$1", [noBarcode.pieces[7].id]);
  for (const invalidMapping of [
    { ...noBarcodeMapping, identifier: -2 }, { ...noBarcodeMapping, description: 12 },
    { ...noBarcodeMapping, description: 3 }, { ...noBarcodeMapping, customer: 2.5 },
    { ...noBarcodeMapping, lot: -1 }, { ...noBarcodeMapping, order: -1 }, { ...noBarcodeMapping, quantity: -1 },
  ]) {
    await actor();
    await assert.rejects(preview(noBarcode.batch, [], 'bad-column-mapping.csv', { ...noBarcodeOptions(noBarcodeRows), mapping: invalidMapping })); checks += 1;
  }
  const spacedRows = noBarcodeRows.map(row => [...row]);
  spacedRows[0][2] = '  cliente   origem sintetico  '; spacedRows[0][4] = `  ${noBarcodeDescriptions[0].toLowerCase().replaceAll(' ', '  ')}  `;
  await actor();
  same(summary(await preview(noBarcode.batch, [], 'case-whitespace.csv', noBarcodeOptions(spacedRows))).can_apply, true, 'customer/description equality only tolerates case and whitespace');
  const misleadingPhysical = mappedCsv(noBarcode, [{ code: noBarcode.pieces[0].barcode, item: noBarcodeItems[1] }]);
  await assertUnsafeList(noBarcode.batch, [], 'barcode-must-not-override-contradicting-item', { lot: noBarcode.lotCode, text: misleadingPhysical });
  // Confirmation recomputes validation against the authoritative original order.
  await owner(); await db.query("UPDATE public.production_orders SET customer_name='CLIENTE ALTERADO' WHERE id=$1", [noBarcode.order]);
  await actor(); await assert.rejects(rpc('confirm_external_packaging_v1', [importId(noBarcodePreview), noBarcode.lotCode])); checks += 1;
  await owner(); await db.query("UPDATE public.production_orders SET customer_name='CLIENTE ORIGEM SINTETICO' WHERE id=$1", [noBarcode.order]);
  const noBarcodeFacts = await noBusinessFacts();
  await actor(); await rpc('confirm_external_packaging_v1', [importId(noBarcodePreview), noBarcode.lotCode]);
  for (const name of matchingMigrations) {
    await owner();
    await assert.rejects(db.exec(await read(`supabase/rollbacks/${name}`)), /ROLLBACK_RUNNING/); checks += 1;
    await db.exec('ROLLBACK');
  }
  await finish(importId(noBarcodePreview));
  same(await noBusinessFacts(), noBarcodeFacts, 'barcode-free application still creates no fabricated readings or productive entries');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE lot_id=$1', [noBarcode.lot]), 7, 'barcode-free complete Items request one replacement each');
  await actor(DENIED);
  const noBarcodeView = await rpc('get_external_packaging_v1', [noBarcode.batch, 0]);
  same(noBarcodeView.rows.map(row => row.traceability_code), noBarcode.pieces.slice(0, 7).map(piece => piece.barcode), 'barcode-free persistent consultation returns actual system traceability for every Item');
  same(noBarcodeView.rows.every(row => row.source_identifier === null && row.match_method === 'order_item'), true, 'barcode-free original identities and matching provenance remain accurate');
  same(noBarcodeView.rows.map(row => row.source_description), noBarcodeDescriptions, 'original source descriptions persist and return after consultation reload');
  same(noBarcodeView.rows.map(row => row.source_customer), Array(7).fill('CLIENTE ORIGEM SINTETICO'), 'original source customer consistency evidence persists and returns after reload');
  // Replacement descriptions/customers come from the original root and order,
  // not from the mutable replacement leaf presentation fields.
  await owner();
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE ORIGEM SINTETICO' WHERE id=$1", [replacement.order]);
  await db.query("UPDATE public.production_pieces SET piece_name='DESCRICAO ALTERADA DA REPOSICAO',customer_name='OUTRO CLIENTE' WHERE id=$1", [leaf]);
  await actor();
  const replacementNoCode = [[replacement.lotCode, replacement.orderCode, 'CLIENTE ORIGEM SINTETICO', 'MACHINING-0', 'PECA SINTETICA', '', '1,0000', '180', 'PRODUTO EM PROCESSO', '801', 'PECAS', '']];
  const replacementNoCodePreview = await preview(replacement.batch, [], 'replacement-without-barcode.csv', { lot: replacement.lotCode, text: noBarcodeText(replacementNoCode), mapping: noBarcodeMapping });
  same(summary(replacementNoCodePreview).can_apply, true, 'barcode-free replacement validates original root description and original order customer');
  same(await ownerScalar("SELECT piece_id::text AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action='missing'", [importId(replacementNoCodePreview)]), leaf, 'original Item resolves the current replacement leaf without creating another physical root');
  await owner();
  const equivalent = await seedFamily(id(116), LSM, 116, 10, 17001);
  const equivalentDescription = 'PAINEL COMPLETO 700X500X15MM BRANCO TX';
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE GRUPO SINTETICO' WHERE id=$1", [equivalent.order]);
  await db.query(`UPDATE public.production_pieces SET piece_name=$1,material='MDF BRANCO TX 15MM',color='BRANCO TX',width=700,height=500,thickness=15,
    grain_direction='horizontal',module_name='PROGRAMA-IGUAL',edge_front='B1',edge_back='B1',edge_left='B0',edge_right='B0'
    WHERE pcp_import_batch_id=$2`, [equivalentDescription, equivalent.batch]);
  const groupRow = (quantity = '3,0000', item = 'MACHINING-0') => [equivalent.lotCode, equivalent.orderCode, 'CLIENTE GRUPO SINTETICO', item, equivalentDescription, '', quantity, '180', 'PRODUTO EM PROCESSO', '801', 'PECAS', ''];
  const groupOptions = rows => ({ lot: equivalent.lotCode, order: equivalent.orderCode, text: noBarcodeText(rows), mapping: noBarcodeMapping });
  await actor();
  const groupPreview = await preview(equivalent.batch, [], '3-of-10-equivalent-units.csv', groupOptions([groupRow()]));
  same(summary(groupPreview).can_apply, true, 'one known reference Item plus quantity three expands to genuinely equivalent Items');
  same(Number(summary(groupPreview).missing_count), 3, 'group quantity three creates three missing physical accounting decisions');
  same(Number(summary(groupPreview).completion_count), 7, 'group ten minus three produces seven logical completion decisions');
  same(Number(summary(groupPreview).declared_missing_quantity), 3, 'declared source quantity is reported separately from CSV row count');
  same(Number(summary(groupPreview).source_row_count), 1, 'one source record is retained despite allocation to three units');
  same(Number(summary(groupPreview).group_match_count), 3, 'group match counter counts allocated units');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND match_context->>'unit_identity_proven'='false'", [importId(groupPreview)]), 10, 'missing and complement alike declare logical group allocation');
  same(await ownerScalar("SELECT array_agg(root_piece_id::text ORDER BY root_piece_id) AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action='missing'", [importId(groupPreview)]), equivalent.pieces.slice(0, 3).map(piece => piece.id), 'equivalent-unit allocation uses a deterministic auditable root order');
  await actor();
  const repeatedGroup = await preview(equivalent.batch, [], 'three-repeat-lines.csv', groupOptions([groupRow('1'), groupRow('1'), groupRow('1')]));
  same(summary(repeatedGroup).can_apply, true, 'repeated reference Item rows aggregate before deciding unit exclusivity');
  same(Number(summary(repeatedGroup).missing_count), 3, 'three repeated records count three missing units without double assignment');
  same(await ownerScalar("SELECT count(distinct root_piece_id)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action='missing'", [importId(repeatedGroup)]), 3, 'each grouped missing unit has a distinct physical accounting root');
  await actor();
  const specGroup = await preview(equivalent.batch, [], 'changed-item-same-full-spec.csv', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  same(summary(specGroup).can_apply, true, 'unknown Item resolves only through exact customer and full description with one complete PCP specification');
  same(await ownerScalar("SELECT bool_and(match_method='order_spec_group') AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action='missing'", [importId(specGroup)]), true, 'description-based grouping is explicitly audited as order_spec_group');
  await actor();
  same(summary(await preview(equivalent.batch, [], 'no-item-or-barcode-columns.csv', { ...groupOptions([groupRow('3', '')]), mapping: { ...noBarcodeMapping, machining: -1 } })).can_apply, true,
    'description and customer mappings can identify one compatible logical group without an Item column');
  for (const quantity of ['11', '0', '-1', '1.5', '', '2,5000']) await assertUnsafeList(equivalent.batch, [], `invalid-group-quantity-${quantity}`, groupOptions([groupRow(quantity)]));
  await actor();
  await assert.rejects(preview(equivalent.batch, [], 'over-limit-before-expansion.csv', groupOptions([groupRow('20000'), groupRow('1') ])), /20.000 unidades/); checks += 1;
  const noCustomerGroup = { ...noBarcodeMapping, customer: -1 };
  await assertUnsafeList(equivalent.batch, [], 'group-customer-mapping-required', { ...groupOptions([groupRow()]), mapping: noCustomerGroup });
  // Every available physical specification participates before state eligibility;
  // no same-dimension shortcut may hide different material, program or route.
  const variantFields = [
    ['material', 'MDF OUTRA COR'], ['color', 'CINZA'], ['width', 701], ['height', 501], ['thickness', 18],
    ['grain_direction', 'vertical'], ['edge_front', 'B2'], ['module_name', 'PROGRAMA-OUTRO'],
  ];
  for (const [field, value] of variantFields) {
    await owner();
    const previous = await scalar(`SELECT ${field} AS value FROM public.production_pieces WHERE id=$1`, [equivalent.pieces[9].id]);
    await db.query(`UPDATE public.production_pieces SET ${field}=$1 WHERE id=$2`, [value, equivalent.pieces[9].id]);
    await assertUnsafeList(equivalent.batch, [], `different-group-${field}`, groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
    await owner(); await db.query(`UPDATE public.production_pieces SET ${field}=$1 WHERE id=$2`, [previous, equivalent.pieces[9].id]);
  }
  await owner();
  await db.query('UPDATE public.production_pieces SET height=NULL WHERE pcp_import_batch_id=$1', [equivalent.batch]);
  await assertUnsafeList(equivalent.batch, [], 'missing-second-plane-dimension', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  await owner(); await db.query('UPDATE public.production_pieces SET height=500 WHERE pcp_import_batch_id=$1', [equivalent.batch]);
  await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','custom-route-a','packaging','shipping'] WHERE pcp_import_batch_id=$1", [equivalent.batch]);
  await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','custom-route-b','packaging','shipping'] WHERE id=$1", [equivalent.pieces[9].id]);
  await assertUnsafeList(equivalent.batch, [], 'different-unknown-route-codes', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  await owner(); await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','edge','packaging','shipping'] WHERE pcp_import_batch_id=$1", [equivalent.batch]);
  // A pinned exact unit overlapping a logical group is explicitly rejected;
  // neither representation can be counted twice.
  const overlapping = noBarcodeText([groupRow('3'), groupRow('1', 'MACHINING-1')]);
  await assertUnsafeList(equivalent.batch, [], 'group-overlaps-exact-item', { ...groupOptions([]), text: overlapping });
  await owner();
  await db.query("UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload||'{\"imageFileName\":\"DESENHO-A.BMP\"}'::jsonb WHERE batch_id=$1", [equivalent.batch]);
  await db.query("UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload||'{\"imageFileName\":\"DESENHO-B.BMP\"}'::jsonb WHERE batch_id=$1 AND barcode_normalized=$2", [equivalent.batch, equivalent.pieces[9].barcode]);
  await assertUnsafeList(equivalent.batch, [], 'different-declared-drawings-without-known-assets', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  await owner();
  await db.query("INSERT INTO public.pcp_piece_images(batch_id,file_key,sha256) VALUES($1,'DESENHO-A.BMP',$2),($1,'DESENHO-B.BMP',$2)", [equivalent.batch, 'a'.repeat(64)]);
  await actor();
  same(summary(await preview(equivalent.batch, [], 'same-image-hash-different-files.csv', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]))).can_apply, true,
    'different drawing filenames with the same actual SHA256 share one specification');
  await owner(); await db.query("UPDATE public.pcp_piece_images SET sha256=$1 WHERE batch_id=$2 AND file_key='DESENHO-B.BMP'", ['b'.repeat(64), equivalent.batch]);
  await assertUnsafeList(equivalent.batch, [], 'different-actual-drawing-hashes', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  await owner();
  await db.query("UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload-'imageFileName' WHERE batch_id=$1", [equivalent.batch]);
  await db.query('DELETE FROM public.pcp_piece_images WHERE batch_id=$1', [equivalent.batch]);
  await db.query("INSERT INTO public.pcp_import_rows(batch_id,row_number,barcode_normalized,normalized_payload) VALUES($1,9999,$2,'{\"pieceCode\":\"CONFLICTING-ORIGIN\",\"pieceName\":\"OUTRA PECA\"}')", [equivalent.batch, equivalent.pieces[9].barcode]);
  await assertUnsafeList(equivalent.batch, [], 'conflicting-original-pcp-rows', groupOptions([groupRow('3', 'ITEM-NOVO-NA-ORIGEM')]));
  await owner(); await db.query('DELETE FROM public.pcp_import_rows WHERE batch_id=$1 AND row_number=9999', [equivalent.batch]);
  // Already packaged units are never assigned to missing slots.
  await owner();
  await db.query("UPDATE public.production_pieces SET status='shipped',packaging_status='packed' WHERE id=$1", [equivalent.pieces[0].id]);
  await actor();
  const packedGroup = await preview(equivalent.batch, [], 'preserve-packed-unit.csv', groupOptions([groupRow('3')]));
  same(summary(packedGroup).can_apply, true, 'equivalent allocation excludes already packaged units');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND action='missing' AND piece_id=$2", [importId(packedGroup), equivalent.pieces[0].id]), 0, 'known packed physical ID can never become a logical missing unit');
  await assertUnsafeList(equivalent.batch, [], 'quantity-exceeds-unpacked-equivalent-units', groupOptions([groupRow('10')]));
  await actor();
  await rpc('confirm_external_packaging_v1', [importId(packedGroup), equivalent.lotCode]);
  const groupFacts = await noBusinessFacts();
  await finish(importId(packedGroup));
  same(await noBusinessFacts(), groupFacts, 'logical-group application fabricates no actual scans or productivity');
  same(await ownerScalar("SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE import_id=$1 AND proven", [importId(packedGroup)]), 0, 'all allocated group evidence is inferred, including packaging');
  same(await ownerScalar('SELECT status AS value FROM public.production_pieces WHERE id=$1', [equivalent.pieces[0].id]), 'shipped', 'real packaged/shipped unit remains unchanged by group allocation');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE lot_id=$1', [equivalent.lot]), 3, 'group requested quantity produces exactly three canonical replacement requests');
  await actor(DENIED);
  const groupView = await rpc('get_external_packaging_v1', [equivalent.batch, 0]);
  same(groupView.rows.length, 3, 'persistent group consultation exposes all three allocated missing units');
  same(groupView.rows.map(row => row.source_unit), [1, 2, 3], 'allocated units retain their original source-record unit position');
  same(groupView.rows.every(row => row.source_quantity === 3 && row.match_context.aggregate_packaging_proven === true && row.match_context.unit_identity_proven === false), true, 'reload exposes quantity proof without claiming a known missing barcode');
  same(await ownerScalar("SELECT bool_and(reason LIKE '%alocação lógica%') AS value FROM public.replacement_orders WHERE lot_id=$1", [equivalent.lot]), true, 'canonical replacement reason declares logical demand without claiming observed physical loss');
  await owner();
  const groupLock = await seedFamily(id(117), LSM, 117, 2, 18001), groupLeaf = id(19500), groupReplacement = id(19501);
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE GRUPO SINTETICO' WHERE id=$1", [groupLock.order]);
  await db.query("UPDATE public.production_pieces SET piece_name=$1,material='MDF BRANCO TX 15MM',color='BRANCO TX',width=700,height=500,thickness=15,module_name='PROGRAMA-IGUAL' WHERE pcp_import_batch_id=$2", [equivalentDescription, groupLock.batch]);
  await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,completed_steps,status,current_stage,is_active,is_replacement,original_piece_id,replacement_status)
    SELECT $1,piece_uid||'.REP.GROUP',traceability_code||'.REP.GROUP',traceability_code,'DESCRICAO DA FOLHA SUBSTITUTA',lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,'{}','in_progress','cut',true,true,id,'in_production' FROM public.production_pieces WHERE id=$2`, [groupLeaf, groupLock.pieces[0].id]);
  await db.query(`INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,reason,status,lot_id,production_order_id,replacement_code,route_steps)
    VALUES($1,$2,$3,'Reposição existente','released',$4,$5,'REP-GROUP-EXISTING',ARRAY['cut','edge','packaging','shipping'])`, [groupReplacement, groupLock.pieces[0].id, groupLeaf, groupLock.lot, groupLock.order]);
  const lockedGroupRow = groupRow('1', 'ITEM-NOVO-NA-ORIGEM'); lockedGroupRow[0] = groupLock.lotCode; lockedGroupRow[1] = groupLock.orderCode;
  await actor();
  const lockedGroupPreview = await preview(groupLock.batch, [], 'group-original-root-revalidation.csv', { lot: groupLock.lotCode, text: noBarcodeText([lockedGroupRow]), mapping: noBarcodeMapping });
  same(summary(lockedGroupPreview).can_apply, true, 'logical equivalence uses the original specification when a replacement leaf has different display data');
  await rpc('confirm_external_packaging_v1', [importId(lockedGroupPreview), groupLock.lotCode]);
  await owner();
  for (const name of matchingMigrations) {
    await assert.rejects(db.exec(await read(`supabase/migrations/${name}`)), /UPGRADE_RUNNING/); checks += 1;
    await db.exec('ROLLBACK');
  }
  await owner(); await db.query("UPDATE public.production_pieces SET material='MDF ALTERADO APOS CONFIRMAR' WHERE id=$1", [groupLock.pieces[0].id]);
  await actor();
  await assert.rejects(rpc('apply_external_packaging_chunk_v1', [importId(lockedGroupPreview)]), /especificação original do grupo mudou/); checks += 1;
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND processed', [importId(lockedGroupPreview)]), 0, 'a changed original root rolls back the entire chunk, including earlier unit changes');
  await owner(); await db.query("UPDATE public.production_pieces SET material='MDF BRANCO TX 15MM' WHERE id=$1", [groupLock.pieces[0].id]);
  await db.query("UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload||'{\"imageFileName\":\"NEW-DRAWING.BMP\"}'::jsonb WHERE batch_id=$1 AND barcode_normalized=$2", [groupLock.batch, groupLock.pieces[0].barcode]);
  await actor();
  await assert.rejects(rpc('apply_external_packaging_chunk_v1', [importId(lockedGroupPreview)]), /especificação original do grupo mudou/); checks += 1;
  await owner(); await db.query("UPDATE public.pcp_import_rows SET normalized_payload=normalized_payload-'imageFileName' WHERE batch_id=$1", [groupLock.batch]);
  await finish(importId(lockedGroupPreview));
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [groupLeaf]), 0, 'logical group referencing a replacement reuses its existing canonical request');
  await actor(); await owner();
  const legacyOrder = await seedFamily(id(110), LSM, 110, 2, 14001);
  await db.query('UPDATE public.production_pieces SET order_number=NULL,production_order_id=NULL WHERE id=$1', [legacyOrder.pieces[0].id]);
  await actor();
  const legacyPreview = await preview(legacyOrder.batch, [legacyOrder.pieces[0].barcode], 'legacy-order.csv', { lot: legacyOrder.lotCode, order: legacyOrder.orderCode });
  same(summary(legacyPreview).can_apply, true, 'exact order resolves through lot when physical row has null denormalized fields');
  await owner();
  await db.query("UPDATE public.production_orders SET status='blocked' WHERE id=$1", [legacyOrder.order]);
  await assertUnsafeList(legacyOrder.batch, [legacyOrder.pieces[0].barcode], 'blocked-parent-order', { lot: legacyOrder.lotCode, order: legacyOrder.orderCode });
  await owner();
  await db.query("UPDATE public.production_orders SET status='in_production' WHERE id=$1", [legacyOrder.order]);
  await db.query("UPDATE public.production_lots SET status='blocked_for_shipping' WHERE id=$1", [legacyOrder.lot]);
  await assertUnsafeList(legacyOrder.batch, [legacyOrder.pieces[0].barcode], 'blocked-parent-lot', { lot: legacyOrder.lotCode, order: legacyOrder.orderCode });
  await owner();
  await db.query("UPDATE public.production_lots SET status='in_progress' WHERE id=$1", [legacyOrder.lot]);
  await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['cut','shipping','packaging'] WHERE id=$1", [legacyOrder.pieces[1].id]);
  await assertUnsafeList(legacyOrder.batch, [legacyOrder.pieces[0].barcode], 'shipping-before-packaging', { lot: legacyOrder.lotCode, order: legacyOrder.orderCode });
  await actor(); await owner();
  const stale = await seedFamily(id(106), LSM, 106, 3, 801);
  await actor();
  const stalePreview = await preview(stale.batch, [stale.pieces[0].barcode], 'stale-list.csv', { lot: stale.lotCode, order: stale.orderCode });
  await owner();
  await db.query('UPDATE public.production_pieces SET width=100 WHERE id=$1', [stale.pieces[1].id]);
  await actor();
  await assert.rejects(rpc('confirm_external_packaging_v1', [importId(stalePreview), stale.lotCode]), error => error.code === '40001'); checks += 1;
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE import_id=$1', [importId(stalePreview)]), 0, 'stale preview cannot create external evidence');
  await actor(); await owner();
  const shipped = await seedFamily(id(107), LSM, 107, 2, 851);
  await db.query("UPDATE public.production_pieces SET status='shipped',packaging_status='packed' WHERE id=$1", [shipped.pieces[1].id]);
  const shippedBefore = await scalar('SELECT to_jsonb(p) AS value FROM public.production_pieces p WHERE id=$1', [shipped.pieces[1].id]);
  await actor();
  const shippedPreview = await preview(shipped.batch, [shipped.pieces[0].barcode], 'existing-shipping.csv', { lot: shipped.lotCode, order: shipped.orderCode });
  await rpc('confirm_external_packaging_v1', [importId(shippedPreview), shipped.lotCode]);
  await finish(importId(shippedPreview));
  same(await ownerScalar('SELECT to_jsonb(p) AS value FROM public.production_pieces p WHERE id=$1', [shipped.pieces[1].id]), shippedBefore, 'existing shipped state remains byte-for-byte unchanged');
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE piece_id=$1', [shipped.pieces[1].id]), 0, 'already shipped piece does not receive fabricated external completion');
  await actor(); await owner();
  const chunked = await seedFamily(id(108), LSM, 108, 57, 1001);
  await actor();
  const cp = await preview(chunked.batch, [chunked.pieces[0].barcode], 'chunk-resume.csv', { lot: chunked.lotCode, order: chunked.orderCode });
  await rpc('confirm_external_packaging_v1', [importId(cp), chunked.lotCode]);
  const refreshBefore = await ownerScalar('SELECT count(*)::int AS value FROM private.test_refresh_calls WHERE batch_id=$1', [chunked.batch]);
  await actor();
  const firstChunk = await rpc('apply_external_packaging_chunk_v1', [importId(cp)]);
  same(Number(summary(firstChunk).processed), 25, 'bounded first chunk commits exactly 25 decisions');
  same(summary(firstChunk).state, 'applying', 'partial chunk does not claim full completion');
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.test_refresh_calls WHERE batch_id=$1', [chunked.batch]), refreshBefore + 1, 'one consolidated batch refresh per 25-piece chunk');
  await owner();
  const blockedPiece = await scalar('SELECT piece_id::text AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND NOT processed ORDER BY piece_id,id LIMIT 1', [importId(cp)]);
  await db.query("UPDATE public.production_pieces SET status='blocked' WHERE id=$1", [blockedPiece]);
  await actor();
  await assert.rejects(rpc('apply_external_packaging_chunk_v1', [importId(cp)]), error => error.code === '40001'); checks += 1;
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND processed', [importId(cp)]), 25, 'concurrent block rolls back the entire next chunk');
  await actor();
  const stopped = await rpc('stop_external_packaging_v1', [importId(cp)]);
  same(summary(stopped).state, 'stopped', 'operator can stop the remaining application without erasing applied evidence');
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=$1 AND processed', [importId(cp)]), 25, 'stopping preserves the committed 25 decisions');
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_imports WHERE id=$1 AND file_bytes IS NOT NULL', [importId(cp)]), 1, 'stopped file remains retained');
  await actor(); await owner();
  await db.query("UPDATE public.production_pieces SET status='planned' WHERE id=$1", [blockedPiece]);
  await actor();
  const resumePreview = await preview(chunked.batch, [chunked.pieces[0].barcode], 'chunk-resume-new.csv', { lot: chunked.lotCode, order: chunked.orderCode, text: `${csv([chunked.pieces[0].barcode], chunked.lotCode, chunked.orderCode)}\r\n` });
  same(summary(resumePreview).can_apply, true, 'fresh preview can resume unresolved work after reviewed block resolution');
  await rpc('confirm_external_packaging_v1', [importId(resumePreview), chunked.lotCode]);
  const resumed = await finish(importId(resumePreview));
  same(summary(resumed).state, 'completed', 'remaining work finishes through repeated resumable chunks');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE original_piece_id=$1', [chunked.pieces[0].id]), 1, 'resume never duplicates the first chunk replacement request');
  let largeFixture = { skipped: true };
  if (process.env.EXTERNAL_PACKAGING_SKIP_SCALE !== '1') {
  await actor(); await owner();
  const large = await seedFamily(id(109), LSM, 109, 2500, 10000);
  const largeMissing = large.pieces.slice(0, 102).map(piece => piece.barcode);
  const largeFactsBefore = await noBusinessFacts();
  await actor();
  const previewStarted = performance.now();
  const largePreview = await preview(large.batch, largeMissing, 'synthetic-2500-pieces-102-missing.csv', { lot: large.lotCode, order: large.orderCode });
  const isolatedPreviewMs = Math.round(performance.now() - previewStarted);
  same(Number(summary(largePreview).total), 2500, 'real-sized lot preview covers all 2500 physical roots');
  same(Number(summary(largePreview).missing_count), 102, 'real-shaped file identifies 102 missing pieces');
  same(Number(summary(largePreview).completion_count), 2398, 'complete lot complement contains 2398 completion candidates');
  await rpc('confirm_external_packaging_v1', [importId(largePreview), large.lotCode]);
  const applyStarted = performance.now();
  const largeDone = await finish(importId(largePreview), 101);
  const isolatedApplyMs = Math.round(performance.now() - applyStarted);
  same(Number(summary(largeDone).processed), 2500, '100 bounded chunks account for every root');
  same(summary(largeDone).state, 'completed', 'real-sized import reaches explicit completion');
  same(await noBusinessFacts(), largeFactsBefore, 'real-sized complement does not fabricate readings or productive entries');
  same(await ownerScalar('SELECT count(*)::int AS value FROM public.replacement_orders WHERE lot_id=$1', [large.lot]), 102, 'exactly 102 automatic replacement requests');
  same(await ownerScalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE import_id=$1', [importId(largePreview)]), 2398 * 3, 'all 2398 completed pieces retain three stage evidence records');
  await actor();
  const firstPage = await rpc('get_external_packaging_v1', [large.batch, 0]);
  const secondPage = await rpc('get_external_packaging_v1', [large.batch, 100]);
  same(firstPage.rows.length, 100, 'persistent missing-list first page is bounded to 100');
  same(firstPage.has_more, true, 'missing-list exposes remaining records');
  same(secondPage.rows.length, 2, 'persistent missing-list second page contains remaining two records');
  same(secondPage.has_more, false, 'last missing-list page is explicit');
  largeFixture = { pieces: 2500, missing: 102, completed: 2398, chunks: 100, isolatedPreviewMs, isolatedApplyMs, refreshBoundary: 'test-only refresh recorder; these durations do not establish production performance' };
  }
  {
  // Current self-service migration is validated after the historical rollback
  // contracts above, which intentionally verify their own frozen baselines.
  const selfServiceMigration = 'supabase/migrations/20261018234500_external_packaging_self_service.sql';
  await owner();
  const selfServiceBaseline = await scalar("SELECT jsonb_agg(jsonb_build_object('identity',oid::regprocedure::text,'body',pg_get_functiondef(oid),'acl',proacl::text) ORDER BY oid::regprocedure::text) value FROM pg_proc WHERE oid=ANY(ARRAY['private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure,'private.external_packaging_preview(uuid,text,text,jsonb)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'private.external_packaging_summary(uuid)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure])");
  await db.exec(await read(selfServiceMigration));
  await db.exec(await read(selfServiceMigration.replace('/migrations/','/rollbacks/')));
  same(await scalar("SELECT jsonb_agg(jsonb_build_object('identity',oid::regprocedure::text,'body',pg_get_functiondef(oid),'acl',proacl::text) ORDER BY oid::regprocedure::text) value FROM pg_proc WHERE oid=ANY(ARRAY['private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure,'private.external_packaging_preview(uuid,text,text,jsonb)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'private.external_packaging_summary(uuid)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure])"),selfServiceBaseline,'self-service rollback restores exact reviewed functions and ACLs');
  await db.exec(await read(selfServiceMigration));
  await assert.rejects(db.exec(await read(selfServiceMigration)),/SOURCE_DRIFT/); checks++;
  await db.exec('ROLLBACK');
  const perfMigration='supabase/migrations/20261018235500_external_packaging_request_indexes.sql';
  const csvCases=['a;b;c\r\n1;2;3\r\n','a\tb\tc\n\n1\t2\t\n','a;b\rc;d\n', '\ufeffa;b\n ; \n', 'a;b\n"texto;com delimitador";"linha\nseguinte"\n','a;b\n"aspas "" escapadas";1\n'];
  const parserBaseline=[];
  for (const text of csvCases) parserBaseline.push((await db.query("SELECT * FROM private.external_packaging_csv_rows(convert_to($1,'UTF8'))",[text])).rows);
  await db.exec(await read(perfMigration));
  for (const [index,text] of csvCases.entries()) same((await db.query("SELECT * FROM private.external_packaging_csv_rows(convert_to($1,'UTF8'))",[text])).rows,parserBaseline[index],`fast parser case ${index}: same source rows, cells and numbering as frozen state machine`);
  await assert.rejects(db.query("SELECT * FROM private.external_packaging_csv_rows(convert_to($1,'UTF8'))",['a;b\n'+'x'.repeat(16385)+';1']),/16.384/);checks++;
  await db.exec(await read(perfMigration.replace('/migrations/','/rollbacks/')));
  await db.exec(await read(perfMigration));
  await db.exec(await read('supabase/migrations/20261018235900_external_packaging_bulk_resolution.sql'));
  await db.exec(await read('supabase/migrations/20261019000100_external_packaging_reuse_revalidation.sql'));
  const assembled=await seedFamily(id(180),LSM,180,5,78000);
  const srcMapping={lot:0,order:1,identifier:-1,machining:3,description:4,customer:2,quantity:5};
  const assemblyText=(qty='1')=>[
    'Lote\tPedido\tCliente\tItem\tDescrição\tQuantidade',
    `${assembled.lotCode}\t${assembled.orderCode}\tCLIENTE TESTE\tACABADO-SEM-CODIGO-PCP\tPORTA MONTADA TESTE\t${qty}`,
    `${assembled.lotCode}\t${assembled.orderCode}\tCLIENTE TESTE\tHARDWARE-SEM-CODIGO-PCP\tPUXADOR TESTE\t1`,
  ].join('\r\n');
  await owner();
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE TESTE' WHERE id=$1",[assembled.order]);
  await db.query("UPDATE public.production_pieces SET material='MDF TESTE 15MM',width=700,height=500,thickness=15 WHERE pcp_import_batch_id=$1",[assembled.batch]);
  await actor();
  const first=await preview(assembled.batch,[],'montagem.csv',{mapping:srcMapping,text:assemblyText()});
  same(first.invalid_count,2,'unmatched products block completion until a responsible decision');
  const recalculated=await rpc('refresh_external_packaging_preview_v1',[importId(first)]);
  same(recalculated.invalid_count,2,'retained source file can be recalculated without uploading or applying it');
  await actor(DENIED); await denied(rpc('refresh_external_packaging_preview_v1',[importId(first)])); await actor();

  let view=await rpc('get_external_packaging_v1',[assembled.batch,0]);
  same(view.pending_rows.length,2,'all resolvable source rows are exposed independently from detailed pagination');
  const opts=await rpc('get_external_packaging_resolution_v1',[importId(first),2]);
  same(opts.candidates.length,5,'composition choices are restricted to roots of the source order');
  await actor(DENIED); await denied(rpc('get_external_packaging_resolution_v1',[importId(first),2]));
  await actor(ALT_ACTOR); await denied(rpc('resolve_external_packaging_v1',[importId(first),2,'outside_pcp',[],'Item externo confirmado']));
  await actor(OTHER,CS); await denied(rpc('get_external_packaging_resolution_v1',[importId(first),2]));
  await actor();
  await assert.rejects(rpc('resolve_external_packaging_v1',[importId(first),2,'components',[foreign.pieces[0].id],'Vínculo da composição conferido']),/fora do lote|outro pedido/);checks++;
  await assert.rejects(rpc('resolve_external_packaging_v1',[importId(first),2,'outside_pcp',[],'sim']),/10 caracteres/);checks++;
  await assert.rejects(rpc('resolve_external_packaging_many_v1',[importId(first),[2,2],'Itens externos confirmados']),/linhas distintas/);checks++;
  const linked=await rpc('resolve_external_packaging_v1',[importId(first),2,'components',assembled.pieces.slice(0,2).map(x=>x.id),'Composição conferida pelo responsável do pedido']);
  same(linked.missing_count,2,'one assembled missing item preserves two explicitly selected components');
  same(linked.invalid_count,1,'other source rows remain blocked until reviewed');
  const resolved=await rpc('resolve_external_packaging_many_v1',[importId(linked),[3],'Puxador fornecido fora do PCP de corte deste lote']);
  same(resolved.can_apply,true,'all explicit decisions yield a valid reviewed complement');
  same(resolved.external_missing_count,1,'external hardware remains counted as missing outside the physical PCP');
  same(resolved.completion_count,3,'only unreserved physical components enter completion complement');
  const facts=await noBusinessFacts();
  await rpc('confirm_external_packaging_v1',[importId(resolved),assembled.lotCode]);
  same((await finish(importId(resolved))).state,'completed','self-service composition and external-item decisions apply end to end');
  same(await noBusinessFacts(),facts,'self-service does not fabricate physical scans or OEE');
  same(await ownerScalar('SELECT count(*)::int value FROM public.replacement_orders WHERE lot_id=$1',[assembled.lot]),2,'only selected physical components create replacements');
  same(await ownerScalar("SELECT count(*)::int value FROM private.external_packaging_evidence WHERE import_id=$1 AND step_code='packaging'",[importId(resolved)]),3,'outside-PCP item creates no fake physical evidence');
  await actor();
  const repeated=await preview(assembled.batch,[],'nova-consulta.csv',{mapping:srcMapping,text:assemblyText()+'\r\n'});
  same(repeated.can_apply,true,'verified lot-specific resolutions are reused for a subsequent source file');
  same(repeated.external_missing_count,1,'reused hardware resolution stays explicitly external');
  await owner(); await db.query("UPDATE public.production_pieces SET material='MDF DIFERENTE APOS REVISAO' WHERE id=$1",[assembled.pieces[0].id]);
  await actor(); const changedSpecification=await preview(assembled.batch,[],'especificacao-alterada.csv',{mapping:srcMapping,text:assemblyText()+'\r\n\r\n'});
  same(changedSpecification.can_apply,false,'changed component specification makes learned composition reviewable rather than silently reused');
  same((await rpc('get_external_packaging_v1',[assembled.batch,0])).pending_rows.length,1,'stale composition can be resolved again through the ordinary UI');

  const changedQty=await preview(assembled.batch,[],'quantidade-alterada.csv',{mapping:srcMapping,text:assemblyText('2')});
  same(changedQty.can_apply,false,'changed quantity cannot reuse an earlier composition decision silently');
  await owner();
  await assert.rejects(db.exec(await read(selfServiceMigration.replace('/migrations/','/rollbacks/'))),/HISTORY_REQUIRES_FORWARD_FIX/);checks++;
  await db.exec('ROLLBACK');
  }
  // The official lot/order fallback is a forward behavior change. Keep the
  // frozen historical contracts above, then exercise the new rule end to end.
  await owner();
  const orderScopeMigration='supabase/migrations/20261019040000_external_packaging_order_scope.sql';
  const planBeforeOrderScope=await scalar("SELECT jsonb_build_object('definition',pg_get_functiondef(oid),'acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef) value FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure");
  await db.exec(await read(orderScopeMigration));
  same(await scalar("SELECT jsonb_build_object('acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef) value FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure"),
    Object.fromEntries(Object.entries(planBeforeOrderScope).filter(([key])=>key!=='definition')),'order fallback preserves private ACL, owner, definer and fixed search path');
  await assert.rejects(db.exec(await read(orderScopeMigration)),/ORDER_SCOPE_SOURCE_DRIFT/);checks++;
  await db.exec('ROLLBACK');
  const orderFamily=await seedFamily(id(181),LSM,181,4,79000);
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE TESTE' WHERE id=$1",[orderFamily.order]);
  const scopeMapping={lot:0,order:1,identifier:-1,machining:3,description:4,customer:2,quantity:5};
  const scopeText=(lot=orderFamily.lotCode,order=orderFamily.orderCode,qty='2')=>[
    'Lote\tPedido\tCliente\tItem\tDescrição\tQuantidade',
    `${lot}\t${order}\tCLIENTE TESTE\tMACHINING-0\tPECA SINTETICA\t1`,
    `${lot}\t${order}\tCLIENTE COM DESCRICAO DIFERENTE\tSORPIVO.0001107\tPAINEL PORTA PIVOTANTE 2167X710X30MM\t1`,
    `${lot}\t${order}\tCLIENTE COM DESCRICAO DIFERENTE\tGALZ.0000012096\tPORTA GALLARDO 816X450X21MM\t${qty}`,
  ].join('\r\n');
  await actor();
  const auto=await preview(orderFamily.batch,[],'especial.csv',{mapping:scopeMapping,text:scopeText()});
  same(auto.can_apply,true,'existing lot and order accept unknown finished products despite differing Item, client, dimensions and description');
  same([auto.declared_missing_quantity,auto.missing_count,auto.order_scope_missing_count,auto.completion_count],[4,1,3,3],
    'declared finished-product quantities stay separate from physical PCP units and its complement');
  same([auto.invalid_count,auto.conflict_count,auto.compound_match_count],[0,0,1],'strong Item match keeps precedence and special rows no longer block');
  same(auto.matching_rule_version,'official_lot_order_v1','preview exposes the applied matching rule version');
  const autoRows=(await rpc('get_external_packaging_v1',[orderFamily.batch,0])).rows;
  const weakRows=autoRows.filter(row=>row.match_method==='order_scope');
  same(weakRows.length,2,'source rows remain visible once per product row including repeated quantity');
  same(weakRows.every(row=>!row.piece_id && row.order_number===orderFamily.orderCode && row.match_context.unit_identity_proven===false),true,
    'lot/order association never claims an observed barcode or a physical component identity');
  same(weakRows.map(row=>row.source_quantity),[1,2],'all source quantities remain visible');
  same(weakRows[0].source_machining,'SORPIVO.0001107','original machining and description remain auditable');
  const factsBeforeOrder=await noBusinessFacts();
  await rpc('confirm_external_packaging_v1',[importId(auto),orderFamily.lotCode]);
  same((await finish(importId(auto))).state,'completed','official file with order-level missing products applies its physical complement');
  same(await noBusinessFacts(),factsBeforeOrder,'new fallback creates no scans or operator/OEE production facts');
  same(await ownerScalar("SELECT count(*)::int value FROM private.external_packaging_evidence WHERE import_id=$1 AND step_code='packaging'",[importId(auto)]),3,
    'only the three absent physical pieces receive packaging completion evidence');
  same(await ownerScalar('SELECT count(*)::int value FROM public.replacement_orders WHERE lot_id=$1',[orderFamily.lot]),1,
    'only the strongly identified physical missing piece creates a component replacement');
  await actor();
  const afterAuto=await rpc('get_external_packaging_v1',[orderFamily.batch,0]);
  same(afterAuto.rows.filter(row=>row.match_method==='order_scope').every(row=>row.result==='external_missing'),true,
    'applied order-level source products stay missing with provenance in the persisted report');
  same((await finish(importId(auto))).state,'completed','replaying completed application remains idempotent');
  await actor();
  for (const [name,text] of [['wrong-lot',scopeText('OTHER-LOT')],['unknown-order',scopeText(undefined,'OTHER-ORDER')],['invalid-quantity',scopeText(undefined,undefined,'1.5')]]) {
    const invalid=await preview(orderFamily.batch,[],`${name}.csv`,{mapping:scopeMapping,text});
    same(invalid.can_apply,false,`${name} cannot be accepted by lot/order fallback`);
    await assert.rejects(rpc('confirm_external_packaging_v1',[importId(invalid),orderFamily.lotCode]));checks++;
  }
  await actor(DENIED);await denied(preview(orderFamily.batch,[],'no-grant.csv',{mapping:scopeMapping,text:scopeText()}));await actor();
  // Operational CSV access is explicitly enabled by role, including accounts
  // whose old per-user CSV flag is false or missing. Sector/active/page checks
  // still authorize the whole-lot operation on the server.
  await owner();
  const operationalMigration='supabase/migrations/20261019041000_external_packaging_operational_access.sql';
  const accessMetadata=await scalar("SELECT jsonb_agg(jsonb_build_object('id',oid::text,'acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef) ORDER BY oid) value FROM pg_proc WHERE oid IN('private.external_packaging_authorize(uuid,boolean)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure)");
  await db.exec(await read(operationalMigration));
  await db.exec(await read('supabase/migrations/20261019042000_external_packaging_operational_scope.sql'));
  same(await scalar("SELECT jsonb_agg(jsonb_build_object('id',oid::text,'acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef) ORDER BY oid) value FROM pg_proc WHERE oid IN('private.external_packaging_authorize(uuid,boolean)'::regprocedure,'private.external_packaging_get(uuid,integer)'::regprocedure)"),accessMetadata,'operational access preserves existing function owner, ACL, definer and search path');
  same(await scalar("SELECT proacl::text value FROM pg_proc WHERE oid='private.external_packaging_can_manage()'::regprocedure"),'{postgres=X/postgres}','operational role helper is private to postgres');
  await assert.rejects(db.exec(await read(operationalMigration)),/OPERATIONAL_CSV_SOURCE_DRIFT/);checks++;
  await db.exec('ROLLBACK');
  const operational=await seedFamily(id(182),LSM,182,2,80000);
  await db.query("UPDATE public.production_orders SET customer_name='CLIENTE TESTE' WHERE id=$1",[operational.order]);
  await db.query('INSERT INTO private.test_hidden_lots(profile_id,lot_id) VALUES($1,$2)',[DENIED,operational.lot]);
  const operationalText=[
    'Lote\tPedido\tCliente\tItem\tDescrição\tQuantidade',
    `${operational.lotCode}\t${operational.orderCode}\tCLIENTE TESTE\tMACHINING-0\tPECA SINTETICA\t1`,
    `${operational.lotCode}\t${operational.orderCode}\tCLIENTE TESTE\tACABADO-1\tPORTA MONTADA\t1`,
  ].join('\r\n');
  for(const role of ['operator','supervisor','quality_manager','manager']) {
    await owner();await db.query("UPDATE public.profiles SET role=$1,permissions=jsonb_build_object('view_order_consultation',true,'manage_external_packaging',false) WHERE id=$2",[role,DENIED]);
    await actor(DENIED);
    same((await rpc('get_external_packaging_v1',[operational.batch,0])).can_mutate,true,`${role} can load and apply CSV without an individual permission even across cells in the authorized sector`);
  }
  await owner();await db.query("UPDATE public.profiles SET role='operator' WHERE id=$1",[DENIED]);await actor(DENIED);
  const operationalPreview=await preview(operational.batch,[],'operador.csv',{mapping:scopeMapping,text:operationalText});
  same(operationalPreview.can_apply,true,'operator uploads an official missing CSV through the same public RPC');
  same((await rpc('get_external_packaging_v1',[operational.batch,0])).latest.id,importId(operationalPreview),'operator can review its own persisted preview');
  await rpc('confirm_external_packaging_v1',[importId(operationalPreview),operational.lotCode]);
  const opResult=await rpc('apply_external_packaging_chunk_v1',[importId(operationalPreview)]);
  same(opResult.state,'completed','operator confirms and executes the official completion end to end');
  await denied(rpc('get_external_packaging_v1',[OTHER_BATCH,0]));
  await owner();await db.query("UPDATE public.profiles SET role='viewer',permissions=jsonb_build_object('view_order_consultation',true,'manage_external_packaging',true) WHERE id=$1",[DENIED]);await actor(DENIED);
  await denied(rpc('get_external_packaging_v1',[operational.batch,0]));
  await owner();await db.query('DELETE FROM private.test_hidden_lots WHERE profile_id=$1',[DENIED]);
  await db.query("UPDATE public.profiles SET permissions=jsonb_build_object('view_order_consultation',true,'manage_external_packaging',false) WHERE id=$1",[DENIED]);await actor(DENIED);
  same((await rpc('get_external_packaging_v1',[operational.batch,0])).can_mutate,false,'viewer remains read-only unless explicitly granted CSV access');
  await denied(preview(operational.batch,[],'viewer.csv',{mapping:scopeMapping,text:operationalText}));
  await owner();await db.query("UPDATE public.profiles SET role='operator',active=false WHERE id=$1",[DENIED]);await actor(DENIED);
  await denied(rpc('get_external_packaging_v1',[operational.batch,0]));
  await owner();await db.query("UPDATE public.profiles SET active=true WHERE id=$1",[DENIED]);
  await actor(null);await denied(rpc('get_external_packaging_v1',[operational.batch,0]));
  await verifyReplacementClosures({ db, id, read, fixture, owner, actor, seedFamily, own, preview, rpc, finish, same, denied, ownerScalar, noBusinessFacts });
  await verifyConsultationReplacements({ db, id, read, fixture, owner, actor, seedFamily, own, preview, rpc, finish, same, denied, ownerScalar, noBusinessFacts });
  const importedIds = [importId(p), importId(newer)];
  await owner();
  await db.query('DELETE FROM public.promob_import_batches WHERE id=$1', [BATCH]);
  same(await scalar('SELECT count(*)::int AS value FROM private.external_packaging_imports WHERE batch_id=$1', [BATCH]), 0, 'deleting PCP lot cascades retained CSV versions');
  same(await scalar('SELECT count(*)::int AS value FROM private.external_packaging_decisions WHERE import_id=ANY($1::uuid[])', [importedIds]), 0, 'lot deletion cascades reconciliation decisions');
  same(await scalar('SELECT count(*)::int AS value FROM private.external_packaging_evidence WHERE import_id=ANY($1::uuid[])', [importedIds]), 0, 'lot deletion cascades its external evidence');
  const rollback = await read(migrationPath.replace('/migrations/', '/rollbacks/'));
  const retainedBefore = await scalar('SELECT count(*)::int AS value FROM private.external_packaging_imports WHERE state=\'completed\'');
  await assert.rejects(db.exec(rollback), /EXTERNAL_PACKAGING_ROLLBACK_HAS_EFFECTS/); checks += 1;
  await db.exec('ROLLBACK');
  same(await scalar('SELECT count(*)::int AS value FROM private.external_packaging_imports WHERE state=\'completed\''), retainedBefore, 'refused rollback retains operational imports');
  console.log(JSON.stringify({ passed: true, checks, migrationPath, privacyMigrations, matchingMigrations, selectionMigrations, exactProductionBaselines: true, isolatedPostgreSQL: true, productionMutations: 0,
    largeFixture }));
} catch (error) {
  await db.exec('ROLLBACK');
  console.error(JSON.stringify({ passed: false, checks, error: error.message, code: error.code, where: error.where, detail: error.detail, query: error.query?.slice(0, 500) }));
  process.exitCode = 1;
} finally { await owner(); await db.close(); }

