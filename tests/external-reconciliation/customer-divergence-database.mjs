import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';

// Isolated PostgreSQL execution of the production planner, preview and
// authorization definitions (captured into fixtures/customer-divergence).
// No production connection, credentials or business records.
const db = new PGlite();
const repoRoot = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, repoRoot), 'utf8');
const fixture = name => read(`tests/external-reconciliation/fixtures/${name}.sql`);
const live = name => read(`tests/external-reconciliation/fixtures/customer-divergence/${name}.sql`);
const MIGRATION = 'supabase/migrations/20261207230000_external_packaging_customer_divergence_authorization_v1.sql';
const ROLLBACK = 'supabase/rollbacks/20261207230000_external_packaging_customer_divergence_authorization_v1.sql';
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPERATOR = id(900), SUPERVISOR = id(901), ADMIN = id(902), MANAGER = id(903), RETIRED = id(904), FOREIGN_SUPERVISOR = id(905);
const LSM = id(1), CS = id(2);
const PCP_CUSTOMER = 'MARIA NEQUICIANE SILVA DE FARIA';
const CSV_CUSTOMER = 'JCA PLANEJADOS LTDA';
const DIVERGENCE = 'Cliente divergente da origem da peça física.';
let checks = 0;
const same = (actual, expected, message) => { assert.deepEqual(actual, expected, message); checks += 1; };
const ok = (actual, message) => { assert.ok(actual, message); checks += 1; };
const scalar = async (sql, params = []) => (await db.query(sql, params)).rows[0]?.value;
const owner = async () => { await db.exec('RESET ROLE'); };
const now = () => Math.floor(Date.now() / 1000);
// passwordAt: seconds since epoch of the password sign-in carried in the JWT amr claim.
const actor = async (uid, { sector = LSM, passwordAt = null } = {}) => {
  await owner();
  const claims = { sub: uid, role: 'authenticated', ...(passwordAt ? { amr: [{ method: 'password', timestamp: passwordAt }] } : {}) };
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.jwt.claims',$2,false),set_config('test.sector',$3,false)",
    [uid, JSON.stringify(claims), sector]);
  await db.exec('SET ROLE authenticated');
};
const rpc = (name, args = []) => scalar(`SELECT public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) AS value`, args);
const rejects = async (promise, pattern, message) => { await assert.rejects(promise, pattern, message); checks += 1; };
const md5 = text => createHash('md5').update(text).digest('hex');
const planDefinition = async () => { await owner(); return scalar("SELECT pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure) AS value"); };

const HEADER = 'Lote (Número)\tPedido (Número)\tCódigo de barras\tCliente\tItem\tDescrição\tQuantidade';
const withBarcode = { lot: 0, order: 1, identifier: 2, customer: 3, machining: 4, description: 5, quantity: 6 };
const withoutBarcode = { lot: 0, order: 1, customer: 3, machining: 4, description: 5, quantity: 6 };
const csv = (family, rows) => [HEADER, ...rows.map(row => [family.lotCode, row.order || family.orderCode, row.code || '', row.customer,
  row.item || '', row.description || 'PECA SINTETICA', row.quantity || '1,0000'].join('\t'))].join('\r\n');
const preview = (family, rows, mapping = withBarcode, name = 'faltantes.csv') => rpc('preview_external_packaging_v1', [
  family.batch, name, Buffer.from(csv(family, rows), 'utf8').toString('base64'), JSON.stringify(mapping)]);
const decisions = async importId => {
  await owner();
  return (await db.query('SELECT source_row,root_piece_id,piece_id,action,reason,match_method,match_context FROM private.external_packaging_decisions WHERE import_id=$1 AND source_row IS NOT NULL ORDER BY source_row,source_unit', [importId])).rows;
};

async function own(relation, resource, sector) {
  await db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES($1,$2,$3) ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id', [relation, resource, sector]);
}

async function seedFamily(number, pieces) {
  const batch = id(number), order = id(number + 1000), lot = id(number + 2000);
  const lotCode = `16${number}`, orderCode = `148${number}`;
  await db.query('INSERT INTO public.production_orders(id,order_code,order_number,status,customer_name) VALUES($1,$2,$2,$3,$4)', [order, orderCode, 'in_production', PCP_CUSTOMER]);
  await db.query('INSERT INTO public.production_lots(id,order_id,production_order_id,lot_code,general_lot_code,status,pcp_import_batch_id) VALUES($1,$2,$2,$3,$3,$4,$5)', [lot, order, lotCode, 'in_progress', batch]);
  await db.query('INSERT INTO public.promob_import_batches(id,general_lot_code,status) VALUES($1,$2,$3)', [batch, lotCode, 'completed']);
  await own('production_orders', order, LSM); await own('production_lots', lot, LSM); await own('promob_import_batches', batch, LSM);
  const rows = pieces.map((piece, i) => ({ id: id(number * 100 + i), code: `${number}0000075${String(i).padStart(4, '0')}`, item: piece.item, name: piece.name || 'PECA SINTETICA' }));
  await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,
      route_steps,completed_steps,status,current_stage,is_active,requires_cut,requires_edge,requires_packaging,width,length,thickness,material)
    SELECT x.id,x.code,x.code,x.item,x.name,$2,$3,$4,$5,$6,ARRAY['cut','edge','packaging','shipping'],'{}','planned','cut',true,true,true,true,600,400,18,'MDF BRANCO'
    FROM jsonb_to_recordset($1::jsonb) AS x(id uuid,code text,item text,name text)`, [JSON.stringify(rows), lot, order, batch, lotCode, orderCode]);
  for (const row of rows) await own('production_pieces', row.id, LSM);
  await db.query(`INSERT INTO public.pcp_import_rows(batch_id,row_number,barcode_normalized,normalized_payload)
    SELECT $2,x.ordinality::integer,x.item->>'code',jsonb_build_object('pieceCode',x.item->>'item','pieceName',x.item->>'name')
    FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS x(item,ordinality)`, [JSON.stringify(rows), batch]);
  return { batch, order, lot, lotCode, orderCode, pieces: rows };
}

async function setup() {
  await db.exec(await fixture('schema'));
  await db.exec(`CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$ SELECT id FROM sector_workspace.production_lots $$;
    CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
      SELECT coalesce(nullif(current_setting('request.jwt.claim',true),''),nullif(current_setting('request.jwt.claims',true),''))::jsonb $$;`);
  for (const name of ['normalize_route_step_code', 'enforce_piece_route_state', 'sync_pcp_batch_progress_from_piece', 'request_piece_replacement_impl', 'request_piece_replacement', 'production_piece_accounting_for_scope']) await db.exec(await fixture(name));
  const migrations = await readdir(new URL('supabase/migrations/', repoRoot));
  for (const suffix of ['_external_packaging_missing_list.sql', '_external_packaging_draft_privacy.sql', '_external_packaging_optional_barcode.sql', '_external_packaging_missing_selection.sql']) {
    for (const name of migrations.filter(file => file.endsWith(suffix)).sort()) await db.exec(await read(`supabase/migrations/${name}`));
  }
  // Production shape around the planner that the older harness migrations predate.
  await db.exec(`ALTER TABLE private.external_packaging_imports ADD COLUMN IF NOT EXISTS source_kind text, ADD COLUMN IF NOT EXISTS admin_reason text, ADD COLUMN IF NOT EXISTS admin_declaration jsonb;
    ALTER TABLE private.external_packaging_decisions DROP CONSTRAINT IF EXISTS external_packaging_decisions_action_check;
    ALTER TABLE private.external_packaging_decisions ADD CONSTRAINT external_packaging_decisions_action_check CHECK(action IN('missing','complete','conflict','invalid','external'));
    CREATE OR REPLACE FUNCTION private.file_job_actor_v1() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT auth.uid() $$;
    CREATE OR REPLACE FUNCTION private.admin_reopen_eligible_v1(p_piece uuid,p_batch uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT NULL::jsonb $$;
    CREATE OR REPLACE FUNCTION private.admin_closed_parent_v1(p_relation text,p_id uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
    CREATE OR REPLACE FUNCTION private.external_packaging_replacement_snapshot(p_root uuid,p_piece uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$ SELECT '{"orders":[]}'::jsonb $$;
    CREATE OR REPLACE FUNCTION private.external_packaging_validate_request_age_v1(p_import uuid) RETURNS void LANGUAGE sql AS $$ SELECT $$;`);
  const baselines = {
    'private.external_packaging_plan': '484d88ada01c5c3f12d89781d09329ce',
    'private.external_packaging_authorize': 'cc0275ef376263b628ee22469f64dbf6',
    'private.external_packaging_can_manage': '5ba7de2c5dae1669b56253f7c05bc8da',
    'private.external_packaging_preview': '82d1e489e075e77fc8360b80a4dad118',
    'public.refresh_external_packaging_preview_v1': '8cf9d1304df3d177d7e3bb800e7ae6ae',
  };
  for (const [name, hash] of Object.entries(baselines)) {
    const definition = await live(name);
    same(md5(definition), hash, `${name}: fixture is the exact production definition`);
    await db.exec(definition);
  }
  await db.exec(`REVOKE ALL ON FUNCTION private.external_packaging_plan(uuid,bytea,jsonb) FROM PUBLIC,authenticated;
    GRANT EXECUTE ON FUNCTION public.refresh_external_packaging_preview_v1(uuid) TO authenticated;`);
  await db.query('INSERT INTO public.sectors(id,name) VALUES($1,$2),($3,$4)', [LSM, 'LSM', CS, 'CS']);
  const people = [
    [OPERATOR, 'operator', 'Operador Teste', true, LSM],
    [SUPERVISOR, 'supervisor', 'Supervisora Teste', true, LSM],
    [ADMIN, 'admin', 'Administrador Teste', true, LSM],
    [MANAGER, 'manager', 'Gerente Teste', true, LSM],
    [RETIRED, 'supervisor', 'Supervisor Inativo', false, LSM],
    [FOREIGN_SUPERVISOR, 'supervisor', 'Supervisor de Outro Setor', true, CS],
  ];
  for (const [uid, role, name, active, sector] of people) {
    await db.query('INSERT INTO auth.users(id) VALUES($1)', [uid]);
    await db.query('INSERT INTO public.profiles(id,role,name,active,permissions) VALUES($1,$2,$3,$4,$5)', [uid, role, name, active, JSON.stringify({ view_order_consultation: true })]);
    await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2)', [uid, sector]);
  }
  const baseline = await planDefinition();
  await db.exec(await read(MIGRATION));
  return { baseline };
}

async function verifyContract(baseline) {
  const patched = await planDefinition();
  ok(patched !== baseline && patched.includes('external_packaging_customer_authorization_v1('), 'planner consults supervisor authorizations');
  await db.exec(await read(MIGRATION));
  same(await planDefinition(), patched, 'migration is idempotent');
  await owner();
  same(await scalar("SELECT proacl::text AS value FROM pg_proc WHERE oid='private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure"), '{postgres=X/postgres}', 'planner ACL preserved');
  for (const [signature, expected] of [
    ['public.authorize_external_packaging_customer_divergence_v1(uuid,integer[],text)', [true, false]],
    ['public.get_external_packaging_customer_divergences_v1(uuid)', [true, false]],
    ['private.external_packaging_customer_authorization_v1(uuid,uuid,text,text)', [false, false]],
    ['private.external_packaging_fresh_password_v1()', [false, false]],
  ]) {
    same([await scalar('SELECT has_function_privilege(\'authenticated\',$1,\'EXECUTE\') AS value', [signature]),
      await scalar('SELECT has_function_privilege(\'anon\',$1,\'EXECUTE\') AS value', [signature])], expected, `${signature}: execute grants`);
  }
  same(await scalar("SELECT has_table_privilege('authenticated','private.external_packaging_customer_authorizations','SELECT') AS value"), false, 'authorizations are not readable by clients');
  same(await scalar("SELECT relrowsecurity AS value FROM pg_class WHERE oid='private.external_packaging_customer_authorizations'::regclass"), true, 'authorizations table has RLS enabled');
}

async function verifyBarcodeDivergence() {
  const family = await seedFamily(111, [{ item: 'TAMB01.00014505' }, { item: 'TAMB01.00014506' }, { item: 'TAMB01.00014507' }, { item: 'TAMB01.00014508' }]);
  const [first, second, third] = family.pieces;
  const rows = [{ code: first.code, item: first.item, customer: PCP_CUSTOMER }, { code: second.code, item: second.item, customer: CSV_CUSTOMER }, { code: third.code, item: third.item, customer: CSV_CUSTOMER }];
  await actor(OPERATOR);
  const blocked = await preview(family, rows, withBarcode, '16111.csv');
  same([blocked.can_apply, Number(blocked.invalid_count), Number(blocked.customer_divergence_count)], [false, 2, 2], 'customer divergence still blocks the file and is counted');
  const invalid = (await decisions(blocked.id)).filter(row => row.action === 'invalid');
  same(invalid.map(row => [row.source_row, row.reason, row.match_context.customer_divergence.match_scope]), [[3, DIVERGENCE, 'exact'], [4, DIVERGENCE, 'exact']], 'divergent rows are reported with their identification');
  same(invalid[0].match_context.customer_divergence.pcp_customer, PCP_CUSTOMER, 'PCP customer is exposed for review');
  same(invalid[0].match_context.customer_divergence.root_piece_id, second.id, 'divergence names the physical piece');

  await actor(OPERATOR);
  const listed = await rpc('get_external_packaging_customer_divergences_v1', [blocked.id]);
  same(listed.rows.map(row => [row.source_row, row.source_customer, row.pcp_customer, row.traceability_code, row.source_machining]),
    [[3, CSV_CUSTOMER, PCP_CUSTOMER, second.code, second.item], [4, CSV_CUSTOMER, PCP_CUSTOMER, third.code, third.item]], 'uploader lists the divergences');
  await actor(SUPERVISOR, { passwordAt: now() });
  await rejects(rpc('get_external_packaging_customer_divergences_v1', [blocked.id]), /própria prévia/, 'another user cannot read the private preview');

  const reason = 'Cliente do pedido foi corrigido no Promob; a peça é a mesma.';
  const authorize = (sourceRows = [3, 4], text = reason) => rpc('authorize_external_packaging_customer_divergence_v1', [blocked.id, sourceRows, text]);
  await actor(OPERATOR, { passwordAt: now() });
  await rejects(authorize(), /supervisor ou administrador/, 'operator cannot authorize, even with a fresh password');
  await actor(MANAGER, { passwordAt: now() });
  await rejects(authorize(), /supervisor ou administrador/, 'manager role cannot authorize');
  await actor(RETIRED, { passwordAt: now() });
  await rejects(authorize(), /supervisor ou administrador/, 'inactive supervisor cannot authorize');
  await actor(FOREIGN_SUPERVISOR, { sector: CS, passwordAt: now() });
  await rejects(authorize(), /setor|Lote não disponível|permiss/i, 'supervisor without access to the lot sector cannot authorize');
  await actor(SUPERVISOR);
  await rejects(authorize(), /Digite a senha/, 'a session without a password sign-in cannot authorize');
  await actor(SUPERVISOR, { passwordAt: now() - 600 });
  await rejects(authorize(), /Digite a senha/, 'a password typed 10 minutes ago no longer authorizes');
  await actor(SUPERVISOR, { passwordAt: now() });
  await rejects(authorize([3, 4], 'curta'), /10 caracteres/, 'justification is required');
  await rejects(authorize([2, 3]), /não tem divergência de cliente/, 'only divergent rows can be authorized');
  await owner();
  same(await scalar('SELECT count(*)::int AS value FROM private.external_packaging_customer_authorizations'), 0, 'refused attempts record nothing');

  await actor(SUPERVISOR, { passwordAt: now() });
  const granted = await authorize();
  same([granted.authorized_count, granted.authorized_role, granted.authorized_by_name], [2, 'supervisor', 'Supervisora Teste'], 'supervisor with a fresh password authorizes');
  await owner();
  const stored = (await db.query('SELECT root_piece_id,source_customer,pcp_customer,requested_by,authorized_by,authorized_role,reason FROM private.external_packaging_customer_authorizations ORDER BY source_row')).rows;
  same(stored.map(row => [row.root_piece_id, row.source_customer, row.pcp_customer, row.requested_by, row.authorized_by, row.authorized_role, row.reason]),
    [[second.id, CSV_CUSTOMER, PCP_CUSTOMER, OPERATOR, SUPERVISOR, 'supervisor', reason], [third.id, CSV_CUSTOMER, PCP_CUSTOMER, OPERATOR, SUPERVISOR, 'supervisor', reason]], 'authorization keeps who asked, who authorized and why');
  const audit = (await db.query("SELECT user_id,metadata FROM public.system_audit_logs WHERE action='external_packaging.customer_divergence_authorized'")).rows;
  same([audit.length, audit[0].user_id, audit[0].metadata.requested_by, audit[0].metadata.source_rows], [1, SUPERVISOR, OPERATOR, [3, 4]], 'authorization is audited');

  await actor(OPERATOR);
  const accepted = await rpc('refresh_external_packaging_preview_v1', [blocked.id]);
  same([accepted.can_apply, Number(accepted.invalid_count), Number(accepted.missing_count), Number(accepted.customer_authorized_count), Number(accepted.completion_count)], [true, 0, 3, 2, 1], 'recalculated preview accepts the authorized rows');
  const missing = (await decisions(accepted.id)).filter(row => row.action === 'missing');
  same(missing.map(row => [row.source_row, row.root_piece_id, row.match_method]), [[2, first.id, 'barcode'], [3, second.id, 'barcode'], [4, third.id, 'barcode']], 'authorized pieces stay missing with their exact identity');
  same(missing[0].match_context, {}, 'matching rows are unchanged');
  ok(missing[1].match_context.reason.startsWith('Cliente divergente aceito por Supervisora Teste (supervisor).'), 'decision explains the accepted divergence');
  same([missing[1].match_context.authorized_by, missing[1].match_context.source_customer, missing[1].match_context.pcp_customer], [SUPERVISOR, CSV_CUSTOMER, PCP_CUSTOMER], 'decision keeps the authorization evidence');

  await actor(OPERATOR);
  const reused = await preview(family, [...rows, { code: family.pieces[3].code, item: family.pieces[3].item, customer: PCP_CUSTOMER }], withBarcode, '16111-nova-versao.csv');
  same([reused.can_apply, Number(reused.customer_authorized_count)], [true, 2], 'a new file of the same lot reuses the authorized pairs');
  const otherCustomer = await preview(family, [{ code: second.code, item: second.item, customer: 'TERCEIRO CLIENTE LTDA' }], withBarcode, 'outro-cliente.csv');
  same([otherCustomer.can_apply, Number(otherCustomer.customer_divergence_count)], [false, 1], 'a different customer still requires authorization');
  const otherDescription = await preview(family, [{ code: second.code, item: second.item, customer: CSV_CUSTOMER, description: 'GAVETA DIFERENTE' }], withBarcode, 'outra-descricao.csv');
  const descriptionRow = (await decisions(otherDescription.id)).find(row => row.action === 'invalid');
  same([otherDescription.can_apply, descriptionRow.reason, descriptionRow.match_context.customer_divergence], [false, 'Descrição divergente da origem da peça física.', undefined], 'description divergence is never authorizable');

  await owner();
  await db.query('UPDATE public.production_orders SET customer_name=$2 WHERE id=$1', [family.order, 'CLIENTE CORRIGIDO NO PCP']);
  await actor(OPERATOR);
  const changedPcp = await preview(family, rows, withBarcode, '16111-pcp-alterado.csv');
  same([changedPcp.can_apply, Number(changedPcp.customer_divergence_count)], [false, 3], 'authorization does not survive a PCP customer change');
  await owner();
  await db.query('UPDATE public.production_orders SET customer_name=$2 WHERE id=$1', [family.order, 'OUTRO CLIENTE NO PCP']);
  await actor(ADMIN, { passwordAt: now() });
  await rejects(rpc('authorize_external_packaging_customer_divergence_v1', [changedPcp.id, [2], reason]), /cliente do PCP mudou/, 'authorization is refused when the PCP changed after the preview');
  await owner();
  await db.query('UPDATE public.production_orders SET customer_name=$2 WHERE id=$1', [family.order, PCP_CUSTOMER]);
}

async function verifyItemAndGroupDivergence() {
  const family = await seedFamily(222, [{ item: 'ITEM-UNICO' }, { item: 'PORTA-PAR' }, { item: 'PORTA-PAR' }, { item: 'OUTRO' }]);
  await actor(OPERATOR);
  const blocked = await preview(family, [{ item: 'ITEM-UNICO', customer: CSV_CUSTOMER }, { item: 'PORTA-PAR', customer: CSV_CUSTOMER, quantity: '2,0000' }], withoutBarcode, 'sem-codigo.csv');
  const invalid = (await decisions(blocked.id)).filter(row => row.action === 'invalid');
  same(invalid.map(row => [row.source_row, row.reason, row.match_context.customer_divergence?.match_scope]), [[2, DIVERGENCE, 'exact'], [3, DIVERGENCE, 'group']], 'order + Item and quantity groups report customer divergence');
  await actor(ADMIN, { passwordAt: now() });
  const granted = await rpc('authorize_external_packaging_customer_divergence_v1', [blocked.id, [2, 3], 'Pedido migrado de cliente pelo comercial.']);
  same([granted.authorized_count, granted.authorized_role], [2, 'admin'], 'administrator authorizes');
  await actor(OPERATOR);
  const accepted = await rpc('refresh_external_packaging_preview_v1', [blocked.id]);
  same([accepted.can_apply, Number(accepted.missing_count), Number(accepted.completion_count), Number(accepted.customer_authorized_count)], [true, 3, 1, 3], 'Item and group rows are accepted after authorization');
  const missing = (await decisions(accepted.id)).filter(row => row.action === 'missing');
  same(missing.map(row => row.match_method), ['order_item', 'order_item_group', 'order_item_group'], 'identification methods are preserved');
  ok(missing.every(row => row.match_context.authorized_role === 'admin'), 'every allocated unit carries the authorization');
  same(missing[1].match_context.unit_identity_proven, false, 'group allocation keeps its logical-unit evidence');
}

async function verifyRollback(baseline) {
  await owner();
  await db.exec(await read(ROLLBACK));
  same(await planDefinition(), baseline, 'rollback restores the exact production planner');
  same(await scalar("SELECT to_regprocedure('public.authorize_external_packaging_customer_divergence_v1(uuid,integer[],text)') IS NULL AS value"), true, 'rollback removes the authorization entry point');
  ok(Number(await scalar('SELECT count(*) AS value FROM private.external_packaging_customer_authorizations')) > 0, 'rollback keeps the authorization audit trail');
  await db.exec(await read(ROLLBACK));
  same(await planDefinition(), baseline, 'rollback is idempotent');
  await db.exec(await read(MIGRATION));
  ok((await planDefinition()).includes('external_packaging_customer_authorization_v1('), 'migration can be applied again after rollback');
}

const { baseline } = await setup();
await verifyContract(baseline);
await verifyBarcodeDivergence();
await verifyItemAndGroupDivergence();
await verifyRollback(baseline);
console.log(`customer divergence authorization: ${checks} checks passed`);
