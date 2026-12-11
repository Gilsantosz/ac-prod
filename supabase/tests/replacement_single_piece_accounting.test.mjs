import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

// Uma peça física conta uma única vez. Liberar uma reposição cria um segundo
// registro (a peça de reposição) e, até a migração 20261211003000, as contagens
// por registro somavam os dois; além disso, o CSV de faltantes concluía a
// reposição sem encerrar a peça original. Este teste reproduz os dois defeitos
// com os textos exatos de produção e prova a correção, o reparo dos dados já
// afetados e os dois rollbacks.
const text = path => readFile(new URL(path, import.meta.url), 'utf8');
const fixture = name => text(`./fixtures/${name}`);
const NAME = '20261211003000_replacement_single_piece_accounting_v1';
const migration = await text(`../migrations/${NAME}.sql`);
const rollback = await text(`../rollbacks/${NAME}.sql`);
const repair = await text('../maintenance/replacement_closed_originals_repair_v1.sql');
const repairRollback = await text('../maintenance/rollback_replacement_closed_originals_repair_v1.sql');

const FUNCTIONS = {
  apply: ['private.external_packaging_apply(uuid)', '16197c45ce1f3834ba391d01a41ced1f', '960b1d34fa9fd6a096370a77ef04913f'],
  integrity: ['public.calcular_integridade_do_lote_impl(uuid)', '92eff17f3f480aeed13d2aa8306221d1', 'f0baca92cbd7f683d192f7776b605cef'],
  loads: ['public.get_consultation_lot_loads_v1(uuid[])', 'fe8b4037d5ca6fdc8896add70610e31e', 'b039cca9c93afad6a9112b30431d7d1a'],
};

const db = new PGlite();
let checks = 0;
const eq = (actual, expected, label) => { assert.deepEqual(actual, expected, label); checks++; };
const exec = sql => db.exec(sql);
const rows = async (sql, args = []) => (await db.query(sql, args)).rows;
const one = async (sql, args = []) => (await rows(sql, args))[0];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const hashes = async () => Object.fromEntries(await Promise.all(Object.entries(FUNCTIONS).map(async ([key, [signature]]) =>
  [key, (await one(`select md5(pg_get_functiondef('${signature}'::regprocedure)) h`)).h])));
const expectedHashes = index => Object.fromEntries(Object.entries(FUNCTIONS).map(([key, value]) => [key, value[index]]));
const metadata = async () => Object.fromEntries(await Promise.all(Object.entries(FUNCTIONS).map(async ([key, [signature]]) =>
  [key, (await one(`select to_jsonb(p) - 'prosrc' m from pg_proc p where p.oid = '${signature}'::regprocedure`)).m])));

const SECTOR = id(1), ACTOR = id(2);
const OPEN = id(10), CLOSED = id(11);
const LOT_A = id(20), LOT_B = id(21), LOT_CLOSED = id(22);
const IMPORT_OLD = id(30), IMPORT_1 = id(31), IMPORT_2 = id(32);
// Peças do lote aberto. A letra é a peça física; o número 1/2 marca a reposição.
const P = Object.fromEntries(['done', 'pending', 'flight', 'flight1', 'csv', 'csv1', 'asked', 'back', 'back1', 'stale', 'stale1',
  'ready', 'chain', 'chain1', 'chain2', 'old', 'old1', 'shut', 'shut1'].map((key, index) => [key, id(100 + index)]));
const ORDER = Object.fromEntries(['flight', 'csv', 'asked', 'back', 'stale', 'chain1', 'chain2', 'old', 'shut'].map((key, index) => [key, id(200 + index)]));
const ROUTE = ['cut', 'edge', 'packaging'];

const piece = async key => one(`select status, replacement_status, packaging_status, current_stage, completed_steps
  from public.production_pieces where id = $1`, [P[key]]);
const official = async batch => one('select total_parts total, completed_parts completed, pending_parts pending from public.promob_import_batches where id = $1', [batch]);
const refreshes = async batch => (await one('select refresh_count n from public.promob_import_batches where id = $1', [batch])).n;
const loads = async batch => {
  const load = await one(`select piece_count, pending_pieces from public.get_consultation_lot_loads_v1(array[$1]::uuid[])`, [batch]);
  return { total: load.piece_count, pending: load.pending_pieces };
};
const integrity = async lot => {
  const { r } = await one('select public.calcular_integridade_do_lote_impl($1) r', [lot]);
  eq(r.success, true, 'integrity answers');
  eq(r.approved_pieces + r.pending_pieces, r.total_pieces, 'integrity counts stay consistent for the page');
  return { total: r.total_pieces, approved: r.approved_pieces, pending: r.pending_pieces, replacement: r.replacement_pieces };
};
const superseded = async key => (await piece(key)).status;

async function insertPiece(key, lot, batch, { status = 'in_progress', replacement = 'none', done = [], packed = false, original = null, code }) {
  await db.query(`insert into public.production_pieces(id, lot_id, pcp_import_batch_id, traceability_code, piece_uid, piece_name, status,
      replacement_status, packaging_status, current_stage, route_steps, completed_steps, is_replacement, original_piece_id)
    values ($1, $2, $3, $4, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
  [P[key], lot, batch, code, `Peça ${key}`, status, replacement, packed ? 'packed' : 'pending',
    done.length === ROUTE.length ? 'Concluída' : ROUTE[done.length], ROUTE, done, Boolean(original), original ? P[original] : null]);
  for (const [index, step] of done.entries()) {
    // Etapas concluídas vêm de leituras aprovadas (ou de evidência do CSV, na reposição já encerrada).
    if (key === 'stale1' || key === 'shut1') {
      await db.query('insert into private.external_packaging_evidence(import_id, piece_id, step_code, proven) values ($1, $2, $3, true)', [IMPORT_OLD, P[key], step]);
    } else {
      await db.query(`insert into public.production_stage_readings(id, piece_id, step_name, status) values ($1, $2, $3, 'approved')`,
        [id(100000 + Object.keys(P).indexOf(key) * 10 + index), P[key], step]);
    }
  }
}
const insertOrder = (key, original, replacementPiece, status) => db.query(
  `insert into public.replacement_orders(id, original_piece_id, replacement_piece_id, lot_id, status, replacement_code, created_at, updated_at)
   select $1, $2, $3, p.lot_id, $4, $5, now() - interval '2 days', now() - interval '1 day' from public.production_pieces p where p.id = $2`,
  [ORDER[key], P[original], replacementPiece ? P[replacementPiece] : null, status, `REP-${key}`]);

async function seed() {
  await db.query(`insert into public.promob_import_batches(id, general_lot_code) values ($1, '16080'), ($2, '15921')`, [OPEN, CLOSED]);
  await db.query(`insert into public.production_lots(id, lot_code, pcp_import_batch_id, order_number, status)
    values ($1, 'L-147887', $4, '147887', 'in_progress'), ($2, 'L-147885', $4, '147885', 'in_progress'), ($3, 'L-140000', $5, '140000', 'in_progress')`,
  [LOT_A, LOT_B, LOT_CLOSED, OPEN, CLOSED]);
  await db.query(`insert into public.pcp_order_load_assignments(batch_id, order_number, load_code)
    values ($1, '147887', '424830'), ($1, '147885', '424830'), ($2, '140000', '400001')`, [OPEN, CLOSED]);
  await exec(`insert into public.routing_steps(code, name, active, sequence) values ('cut','Corte',true,1), ('edge','Borda',true,2), ('packaging','Embalagem',true,3);`);

  // Pedido 147887.
  await insertPiece('done', LOT_A, OPEN, { code: '10205560', status: 'completed', done: ROUTE, packed: true });
  await insertPiece('pending', LOT_A, OPEN, { code: '10205561', done: ['cut'] });
  // Reposição em fabricação: dois registros para a mesma peça física.
  await insertPiece('flight', LOT_A, OPEN, { code: '10205568', status: 'replacement_requested', replacement: 'in_production', done: ['cut'] });
  await insertPiece('flight1', LOT_A, OPEN, { code: '10205568.REP.A318762D', replacement: 'in_production', original: 'flight' });
  // Reposição em fabricação que o próximo CSV conclui.
  await insertPiece('csv', LOT_A, OPEN, { code: '10205569', status: 'replacement_requested', replacement: 'in_production', done: ['cut'] });
  await insertPiece('csv1', LOT_A, OPEN, { code: '10205569.REP.3332EF8E', replacement: 'in_production', done: ['cut'], original: 'csv' });
  // Reposição apenas solicitada: ainda não existe peça de reposição.
  await insertPiece('asked', LOT_A, OPEN, { code: '10205570', status: 'replacement_requested', replacement: 'requested', done: ['cut'] });
  // Reposição cancelada: a original voltou ao fluxo e conta sozinha.
  await insertPiece('back', LOT_A, OPEN, { code: '10205571', done: ['cut'] });
  await insertPiece('back1', LOT_A, OPEN, { code: '10205571.REP.72878B31', status: 'cancelled', original: 'back' });
  // Reposição já concluída por um CSV anterior: a original ficou "em reposição" (dado a reparar).
  await insertPiece('stale', LOT_A, OPEN, { code: '10205572', status: 'replacement_requested', replacement: 'in_production' });
  await insertPiece('stale1', LOT_A, OPEN, { code: '10205572.REP.34C5EB83', status: 'completed', replacement: 'replaced', done: ROUTE, packed: true, original: 'stale' });
  // Pedido 147885: uma peça pronta e uma reposição da reposição.
  await insertPiece('ready', LOT_B, OPEN, { code: '10205580', status: 'completed', done: ROUTE, packed: true });
  await insertPiece('chain', LOT_B, OPEN, { code: '10205581', status: 'replacement_requested', replacement: 'in_production', done: ['cut'] });
  await insertPiece('chain1', LOT_B, OPEN, { code: '10205581.REP.1FD88781', status: 'replacement_requested', replacement: 'in_production', original: 'chain' });
  await insertPiece('chain2', LOT_B, OPEN, { code: '10205581.REP.6A475F8E', replacement: 'in_production', original: 'chain1' });
  // Lote encerrado administrativamente: fora do alcance do reparo.
  await insertPiece('old', LOT_CLOSED, CLOSED, { code: '10100001', status: 'completed', done: ROUTE, packed: true });
  await insertPiece('old1', LOT_CLOSED, CLOSED, { code: '10100001.REP.4D54CAE9', status: 'completed', done: ROUTE, packed: true, original: 'old' });
  await insertPiece('shut', LOT_CLOSED, CLOSED, { code: '10100002', status: 'replacement_requested', replacement: 'in_production' });
  await insertPiece('shut1', LOT_CLOSED, CLOSED, { code: '10100002.REP.0B1C2D3E', status: 'completed', replacement: 'replaced', done: ROUTE, packed: true, original: 'shut' });

  await insertOrder('flight', 'flight', 'flight1', 'released');
  await insertOrder('csv', 'csv', 'csv1', 'released');
  await insertOrder('asked', 'asked', null, 'requested');
  await insertOrder('back', 'back', 'back1', 'cancelled');
  await insertOrder('stale', 'stale', 'stale1', 'completed');
  await insertOrder('chain1', 'chain', 'chain1', 'released');
  await insertOrder('chain2', 'chain1', 'chain2', 'released');
  await insertOrder('old', 'old', 'old1', 'completed');
  await insertOrder('shut', 'shut', 'shut1', 'completed');

  await db.query('select public.refresh_pcp_batch_progress($1), public.refresh_pcp_batch_progress($2)', [OPEN, CLOSED]);
  await db.query('update public.promob_import_batches set production_closed_at = now(), refresh_count = 0 where id = $1', [CLOSED]);
  await db.query('update public.promob_import_batches set refresh_count = 0 where id = $1', [OPEN]);
}

// Uma decisão por peça original do lote, como a prévia do CSV grava.
async function createImport(importId, decisions) {
  await db.query(`insert into private.external_packaging_imports(id, batch_id, sector_id, file_name, file_hash, state, created_by, summary)
    values ($1, $2, $3, $4, 'hash', 'applying', $5, '{}')`, [importId, OPEN, SECTOR, `faltantes-${importId.slice(-2)}.csv`, ACTOR]);
  for (const [index, [root, leaf, action, closesReplacement]] of decisions.entries()) {
    await db.query(`insert into private.external_packaging_decisions(import_id, root_piece_id, piece_id, source_row, action, before_state, route_prefix, match_context)
      select $1, $2, p.id, $4::integer, $5, to_jsonb(p), p.route_steps,
        case when $6::boolean then jsonb_build_object('replacement_completion', private.external_packaging_replacement_snapshot($2, p.id)) else '{}'::jsonb end
      from public.production_pieces p where p.id = $3`,
    [importId, P[root], P[leaf], action === 'missing' ? index + 2 : null, action, Boolean(closesReplacement)]);
  }
}
const applyImport = async importId => (await one('select private.external_packaging_apply($1) r', [importId])).r;
const decisionResults = async importId => Object.fromEntries((await rows(`select p.traceability_code code, d.result
  from private.external_packaging_decisions d join public.production_pieces p on p.id = d.root_piece_id where d.import_id = $1`, [importId]))
  .map(row => [row.code, row.result]));
const FIRST_FILE = [
  ['done', 'done', 'complete'], ['pending', 'pending', 'complete'],
  ['flight', 'flight1', 'missing'], ['csv', 'csv1', 'complete', true], ['asked', 'asked', 'missing'],
  ['back', 'back', 'complete'], ['stale', 'stale1', 'complete'],
  ['ready', 'ready', 'complete'], ['chain', 'chain2', 'complete', true],
];
const FIRST_RESULTS = {
  10205560: 'already_completed', 10205561: 'externally_completed', 10205568: 'replacement_existing',
  10205569: 'externally_completed', 10205570: 'replacement_existing', 10205571: 'externally_completed',
  10205572: 'already_completed', 10205580: 'already_completed', 10205581: 'externally_completed',
};

try {
  await exec(await fixture('replacement_single_piece_schema.sql'));
  await exec(await fixture('replacement_single_piece_helpers-20261211-baseline.sql'));
  for (const name of ['private-external_packaging_apply', 'calcular_integridade_do_lote_impl', 'get_consultation_lot_loads_v1']) {
    await exec(`${await fixture(`${name}-20261211-baseline.sql`)};`);
  }
  // Mesmas definições de gatilho da produção.
  await exec(`
    create trigger admin_batch_closed_lifecycle_guard before insert or update on public.production_pieces
      for each row execute function private.admin_batch_closed_lifecycle_guard();
    create trigger trg_enforce_piece_route_state before update of completed_steps, current_stage, status, replacement_status on public.production_pieces
      for each row execute function public.enforce_piece_route_state();
    create trigger trg_sync_pcp_batch_progress_from_piece after update of completed_steps, status, pcp_import_batch_id, route_steps on public.production_pieces
      for each row execute function public.sync_pcp_batch_progress_from_piece();
    select set_config('test.sector', '${SECTOR}', false), set_config('test.actor', '${ACTOR}', false);`);
  eq(await hashes(), expectedHashes(1), 'fixtures reproduce the exact production sources');
  const sourceMetadata = await metadata();
  await seed();

  // Nove peças físicas no lote aberto: três prontas e seis faltando.
  const OPEN_OFFICIAL = { total: 9, completed: 3, pending: 6 };
  eq(await official(OPEN), OPEN_OFFICIAL, 'official accounting follows the replacement link and counts each physical piece once');

  // --- Defeito 1: as contagens por registro somam a original e a reposição. ---
  eq(await loads(OPEN), { total: 14, pending: 11 }, 'before: the lot load counts 14 records for 9 physical pieces');
  eq(await integrity(LOT_A), { total: 10, approved: 2, pending: 8, replacement: 6 }, 'before: the order integrity counts 10 records for 7 physical pieces');
  eq(await integrity(LOT_B), { total: 4, approved: 1, pending: 3, replacement: 3 }, 'before: a replacement chain counts three times');
  eq(await loads(CLOSED), { total: 4, pending: 1 }, 'before: closed lot also counts replacement records again');

  // --- Defeito 2: o CSV conclui a reposição e esquece a peça original. ---
  await exec('begin');
  await createImport(IMPORT_1, FIRST_FILE);
  eq((await applyImport(IMPORT_1)).state, 'completed', 'before: official file applied');
  eq(await decisionResults(IMPORT_1), FIRST_RESULTS, 'before: decisions');
  eq(await piece('csv1'), { status: 'completed', replacement_status: 'replaced', packaging_status: 'packed', current_stage: 'Concluída', completed_steps: ROUTE }, 'before: replacement piece closed');
  eq((await one('select status from public.replacement_orders where id = $1', [ORDER.csv])).status, 'completed', 'before: replacement order closed');
  eq(await superseded('csv'), 'replacement_requested', 'before: the original stays "em reposição" forever');
  eq([await superseded('chain'), await superseded('chain1')], ['replacement_requested', 'replacement_requested'], 'before: so does every original of a chain');
  eq(await official(OPEN), { total: 9, completed: 7, pending: 2 }, 'before: official totals are right (2 missing in the file)');
  eq(await loads(OPEN), { total: 14, pending: 7 }, 'before: the load still shows 7 pending for a file with 2 missing pieces');
  await exec('rollback');
  eq(await official(OPEN), OPEN_OFFICIAL, 'baseline run left no trace');

  // --- Migração ---
  await exec(migration);
  eq(await hashes(), expectedHashes(2), 'migration installs the reviewed sources');
  eq(await metadata(), sourceMetadata, 'owner, ACL, volatility, security and configuration are preserved');
  await exec(migration);
  eq(await hashes(), expectedHashes(2), 'idempotent reapply');

  // Cada peça física conta uma vez e as contagens por registro batem com a oficial.
  eq(await loads(OPEN), { total: 9, pending: 6 }, 'after: lot load equals the official accounting');
  eq({ total: (await loads(OPEN)).total, pending: (await loads(OPEN)).pending },
    { total: (await official(OPEN)).total, pending: (await official(OPEN)).pending }, 'after: load and official totals are the same numbers');
  eq(await integrity(LOT_A), { total: 7, approved: 2, pending: 5, replacement: 3 }, 'after: order integrity counts 7 physical pieces');
  eq(await integrity(LOT_B), { total: 2, approved: 1, pending: 1, replacement: 1 }, 'after: the chain is one piece');
  eq(await loads(CLOSED), { total: 2, pending: 0 }, 'after: closed lot counts two physical pieces, none pending');
  eq(await integrity(LOT_CLOSED), { total: 2, approved: 2, pending: 0, replacement: 0 }, 'after: closed order integrity');
  // A reposição cancelada não esconde a original; cancelar a reposição em fabricação devolve a original à contagem.
  await exec('begin');
  await db.query(`update public.production_pieces set status = 'cancelled' where id = $1`, [P.flight1]);
  eq(await integrity(LOT_A), { total: 7, approved: 2, pending: 5, replacement: 3 }, 'after: cancelling the replacement piece puts the original back, still one piece');
  eq(await loads(OPEN), { total: 9, pending: 6 }, 'after: same for the load');
  await exec('rollback');

  // --- O CSV agora encerra a cadeia inteira ---
  const refreshesBefore = await refreshes(OPEN);
  await createImport(IMPORT_1, FIRST_FILE);
  eq((await applyImport(IMPORT_1)).state, 'completed', 'after: official file applied');
  eq(await decisionResults(IMPORT_1), FIRST_RESULTS, 'after: same decisions as before');
  eq(await refreshes(OPEN) - refreshesBefore, 1, 'after: still one progress recalculation per file, not one per piece');
  eq(await piece('csv1'), { status: 'completed', replacement_status: 'replaced', packaging_status: 'packed', current_stage: 'Concluída', completed_steps: ROUTE }, 'after: replacement piece closed');
  eq(await piece('csv'), { status: 'replaced', replacement_status: 'replaced', packaging_status: 'pending', current_stage: 'Concluída', completed_steps: ROUTE }, 'after: the original is closed as replaced, like the replacement station does');
  eq([await superseded('chain'), await superseded('chain1'), await superseded('chain2')], ['replaced', 'replaced', 'completed'], 'after: every original of the chain is closed');
  eq((await piece('chain')).completed_steps, ROUTE, 'after: chain root route closed');
  eq((await rows('select status from public.replacement_orders where id = any($1::uuid[]) order by id', [[ORDER.csv, ORDER.chain1, ORDER.chain2]])).map(row => row.status),
    ['completed', 'completed', 'completed'], 'after: chain orders closed');
  eq(await piece('flight'), { status: 'replacement_requested', replacement_status: 'in_production', packaging_status: 'pending', current_stage: 'edge', completed_steps: ['cut'] }, 'after: a replacement still in production is untouched');
  eq(await piece('asked'), { status: 'replacement_requested', replacement_status: 'requested', packaging_status: 'pending', current_stage: 'edge', completed_steps: ['cut'] }, 'after: a requested replacement is untouched');
  eq(await superseded('stale'), 'replacement_requested', 'after: pieces closed by earlier files need the data repair');
  eq(await official(OPEN), { total: 9, completed: 7, pending: 2 }, 'after: official totals');
  eq(await loads(OPEN), { total: 9, pending: 2 }, 'after: the load shows the 2 pieces missing in the file');
  eq(await integrity(LOT_A), { total: 7, approved: 5, pending: 2, replacement: 2 }, 'after: order integrity shows the same 2 pieces');
  eq(await integrity(LOT_B), { total: 2, approved: 2, pending: 0, replacement: 0 }, 'after: finished order');
  eq((await rows(`select action from public.system_audit_logs order by id`)).map(row => row.action).filter(action => action === 'replacement.external_completed').length, 3, 'after: one audit entry per closed order');

  // --- Reparo dos dados já afetados ---
  const beforeRepair = await official(OPEN);
  await exec(repair);
  eq(await piece('stale'), { status: 'replaced', replacement_status: 'replaced', packaging_status: 'pending', current_stage: 'Concluída', completed_steps: ROUTE }, 'repair closes the stale original');
  eq(await rows('select piece_id, replacement_order_id, replacement_piece_id, batch_id, previous_status, previous_replacement_status, previous_current_stage, previous_completed_steps from private.replacement_closed_originals_repair_v1'),
    [{ piece_id: P.stale, replacement_order_id: ORDER.stale, replacement_piece_id: P.stale1, batch_id: OPEN, previous_status: 'replacement_requested',
      previous_replacement_status: 'in_production', previous_current_stage: 'cut', previous_completed_steps: [] }], 'repair keeps the previous state for rollback');
  eq(await official(OPEN), beforeRepair, 'repair does not change the official totals');
  eq(await superseded('shut'), 'replacement_requested', 'repair leaves administratively closed lots alone');
  eq([await superseded('flight'), await superseded('asked')], ['replacement_requested', 'replacement_requested'], 'repair leaves open replacements alone');
  const repairLog = await rows(`select entity_id, metadata from public.system_audit_logs where action = 'replacement.closed_original_repaired'`);
  eq(repairLog.map(row => [row.entity_id, row.metadata.pieces, row.metadata.piece_ids]), [[OPEN, 1, [P.stale]]], 'repair is audited per lot');
  eq(await loads(OPEN), { total: 9, pending: 2 }, 'repair keeps the load counts');
  eq(await integrity(LOT_A), { total: 7, approved: 5, pending: 2, replacement: 2 }, 'repair keeps the order integrity');
  await exec(repair);
  eq((await one('select count(*)::int n from private.replacement_closed_originals_repair_v1')).n, 1, 'repair rerun finds nothing to do');
  eq((await rows(`select 1 from public.system_audit_logs where action = 'replacement.closed_original_repaired'`)).length, 1, 'repair rerun writes nothing');

  // Reverter o reparo devolve o estado anterior; repetir o reparo conserta de novo.
  await exec(repairRollback);
  eq(await piece('stale'), { status: 'replacement_requested', replacement_status: 'in_production', packaging_status: 'pending', current_stage: 'cut', completed_steps: [] }, 'repair rollback restores the piece');
  eq((await one('select count(*)::int n from private.replacement_closed_originals_repair_v1')).n, 0, 'repair rollback clears its record');
  eq(await official(OPEN), beforeRepair, 'repair rollback keeps the official totals');
  await exec(repairRollback);
  await exec(repair);
  eq(await superseded('stale'), 'replaced', 'repair can run again after its rollback');

  // --- O arquivo seguinte convive com originais substituídas ---
  await createImport(IMPORT_2, [
    ['done', 'done', 'complete'], ['pending', 'pending', 'complete'], ['flight', 'flight1', 'complete', true], ['csv', 'csv1', 'complete'],
    ['asked', 'asked', 'missing'], ['back', 'back', 'complete'], ['stale', 'stale1', 'complete'], ['ready', 'ready', 'complete'], ['chain', 'chain2', 'complete'],
  ]);
  eq((await applyImport(IMPORT_2)).state, 'completed', 'next official file applies over replaced originals');
  eq([await superseded('flight'), await superseded('flight1')], ['replaced', 'completed'], 'next file closes the replacement that was in production');
  eq(await official(OPEN), { total: 9, completed: 8, pending: 1 }, 'next file: official totals');
  eq(await loads(OPEN), { total: 9, pending: 1 }, 'next file: load equals the official totals');
  eq(await integrity(LOT_A), { total: 7, approved: 6, pending: 1, replacement: 1 }, 'next file: only the requested replacement is missing');
  eq((await one(`select count(*)::int n from public.production_pieces where pcp_import_batch_id = $1 and status = 'replaced'`, [OPEN])).n, 5, 'five superseded originals are closed');

  // --- Rollback da migração e proteção contra divergência ---
  await exec(rollback);
  eq(await hashes(), expectedHashes(1), 'rollback restores the exact previous sources');
  eq(await metadata(), sourceMetadata, 'rollback preserves metadata');
  await exec(rollback);
  eq(await hashes(), expectedHashes(1), 'idempotent rollback');
  await exec(migration);
  eq(await hashes(), expectedHashes(2), 'reapply after rollback');

  const applySource = (await one(`select pg_get_functiondef('${FUNCTIONS.apply[0]}'::regprocedure) d`)).d;
  await exec(applySource.replace('declare file_job_source_preparation', 'declare /* drift */ file_job_source_preparation'));
  await assert.rejects(exec(migration), /REPLACEMENT_SINGLE_PIECE_SOURCE_DRIFT/); checks++;
  await exec('rollback');
  await assert.rejects(exec(rollback), /REPLACEMENT_SINGLE_PIECE_SOURCE_DRIFT/); checks++;
  await exec('rollback');
  const drifted = await hashes();
  eq([FUNCTIONS.apply[1], FUNCTIONS.apply[2]].includes(drifted.apply), false, 'drifted source left untouched');
  eq([drifted.integrity, drifted.loads], [FUNCTIONS.integrity[2], FUNCTIONS.loads[2]], 'a rejected run changes nothing else');
  console.log(JSON.stringify({ checks, success: true }));
} finally { await db.close(); }
