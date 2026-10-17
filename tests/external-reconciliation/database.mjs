import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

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
  ...barcodes.map((code, i) => [lot, order, code, 'CLIENTE SINTETICO', `MOD-${i}`, 'PECA TESTE', '', '1,0000'].join('\t')),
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
  return { main, foreign, migrationPath, privacyMigrations };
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
    const rollback = await read(migrationPath.replace('/migrations/', '/rollbacks/'));
    await clean.exec(rollback); await clean.exec(rollback);
    same((await clean.query('SELECT proname,pg_get_functiondef(oid) definition FROM pg_proc WHERE proname=ANY($1::text[]) ORDER BY proname', [signatures])).rows, sourcesBefore, 'guarded clean rollback restores exact three production function sources, idempotently');
    same((await clean.query("SELECT count(*)::int value FROM pg_class WHERE relnamespace='private'::regnamespace AND relname IN('external_packaging_imports','external_packaging_decisions','external_packaging_evidence','external_packaging_context')")).rows[0].value, 4, 'rollback retains every CSV/evidence/audit table');
    same((await clean.query("SELECT has_function_privilege('authenticated','public.preview_external_packaging_v1(uuid,text,text,jsonb)','EXECUTE') value")).rows[0].value, false, 'rollback disables entry points without deleting retained evidence');
  } finally { await clean.close(); }
}

try {
  const { main, foreign, migrationPath, privacyMigrations } = await setup();
  await verifyCleanRollback(migrationPath);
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
  console.log(JSON.stringify({ passed: true, checks, migrationPath, privacyMigrations, exactProductionBaselines: true, isolatedPostgreSQL: true, productionMutations: 0,
    largeFixture }));
} catch (error) {
  await db.exec('ROLLBACK');
  console.error(JSON.stringify({ passed: false, checks, error: error.message, code: error.code, where: error.where, detail: error.detail, query: error.query?.slice(0, 500) }));
  process.exitCode = 1;
} finally { await owner(); await db.close(); }
