import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Isolated PostgreSQL fixture. The read policies deliberately intersect a
// permissive cell/route scope with a restrictive request-local sector scope.
// No credentials, remote database or production records are used.
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log(`PASS ${name}`); };
const rows = async (limit = 31, cursor = null) => (await db.query('SELECT * FROM public.list_order_consultation_lots_v1($1,$2,$3,$4)', [limit, cursor?.created_at || null, cursor?.id || null, cursor?.kind || null])).rows;
const allRows = async () => {
  const result = []; let cursor = null;
  for (;;) {
    const page = await rows(31, cursor); result.push(...page);
    if (page.length < 31) return result;
    cursor = page.at(-1);
  }
};
const select = async (profile = 1, sector = 900) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.headers',$2,false)", [profile ? id(profile) : '', JSON.stringify(sector ? { 'x-client-info': `acprod-workspace/1/${id(sector)}` } : {})]);
  await db.exec('SET ROLE authenticated');
};
const addBatch = async (n, { sector = 900, status = 'processed', code = '001234', filename = `arquivo-${n}.csv`, createdAt = '2026-10-17T10:00:00Z' } = {}) => {
  await db.query('INSERT INTO public.promob_import_batches(id,sector_id,status,general_lot_code,file_name,created_at) VALUES($1,$2,$3,$4,$5,$6)', [id(n), id(sector), status, code, filename, createdAt]);
};
const addLot = async (n, batch, { sector = 900, status = null, currentStatus = null, cell = 'A', routeCell = null, code = '000007', createdAt = '2026-10-17T10:00:00Z' } = {}) => {
  await db.query('INSERT INTO public.production_lots(id,pcp_import_batch_id,sector_id,status,current_status,current_cell,route_cell,lot_code,order_number,customer_name,created_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)', [id(n), batch ? id(batch) : null, id(sector), status, currentStatus, cell, routeCell, code, '000123', `Cliente ${n}`, createdAt]);
};
try {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated;
    CREATE SCHEMA auth; CREATE SCHEMA private;
    GRANT USAGE ON SCHEMA auth, private TO authenticated, anon;
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    CREATE TABLE public.profiles(id uuid PRIMARY KEY,role text,active boolean,permissions jsonb);
    ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
    CREATE POLICY self_read ON public.profiles FOR SELECT TO authenticated USING(id=auth.uid());
    GRANT SELECT ON public.profiles TO authenticated;
    INSERT INTO public.profiles VALUES
      ('${id(1)}','viewer',true,'{"view_traceability":false,"view_order_consultation":true}'),
      ('${id(2)}','operator',true,'{"view_traceability":true,"view_order_consultation":false}'),
      ('${id(3)}','viewer',false,'{"view_order_consultation":true}'),
      ('${id(4)}','admin',true,'{}');
    CREATE FUNCTION private.ws_requested_sector() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
    DECLARE marker text; selected uuid;
    BEGIN
      marker := coalesce(nullif(current_setting('request.headers',true),'')::jsonb->>'x-client-info','');
      IF marker='' THEN RETURN NULL; END IF;
      IF marker !~ '^acprod-workspace/1/[0-9a-fA-F-]{36}$' THEN RAISE EXCEPTION 'WORKSPACE_INVALID_CONTEXT' USING ERRCODE='42501'; END IF;
      selected := substring(marker FROM 20)::uuid;
      IF auth.uid() IS NULL OR selected NOT IN ('${id(900)}','${id(901)}') OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN
        RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING ERRCODE='42501';
      END IF;
      RETURN selected;
    END; $$;
    CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,sector_id uuid,status text,general_lot_code text,file_name text,created_at timestamptz);
    CREATE TABLE public.production_lots(id uuid PRIMARY KEY,pcp_import_batch_id uuid,sector_id uuid,status text,current_status text,current_cell text,route_cell text,lot_code text,order_number text,customer_name text,created_at timestamptz);
    ALTER TABLE public.promob_import_batches ENABLE ROW LEVEL SECURITY;
    ALTER TABLE public.production_lots ENABLE ROW LEVEL SECURITY;
    GRANT SELECT ON public.promob_import_batches,public.production_lots TO authenticated;
    CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
      SELECT id FROM public.production_lots WHERE current_cell='A' OR route_cell='A'
    $$;
    CREATE POLICY production_lots_scoped_read ON public.production_lots FOR SELECT TO authenticated USING (id IN (SELECT public.current_profile_readable_lot_ids()));
    CREATE POLICY workspace_selected_read ON public.production_lots AS RESTRICTIVE FOR SELECT TO authenticated USING(sector_id=private.ws_requested_sector());
    CREATE POLICY workspace_selected_read ON public.promob_import_batches AS RESTRICTIVE FOR SELECT TO authenticated USING(sector_id=private.ws_requested_sector());
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/20261015155356_order_consultation_page_access.sql', import.meta.url), 'utf8'));
  const beforePolicies = (await db.query('SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies ORDER BY schemaname,tablename,policyname')).rows;
  await db.exec(await readFile(new URL('../../supabase/migrations/20261017163500_order_consultation_ongoing_lots.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/20261017172000_order_consultation_valid_pcp_lots.sql', import.meta.url), 'utf8'));
  await db.exec('ALTER TABLE public.promob_import_batches ADD COLUMN production_archived boolean, ADD COLUMN production_closed_at timestamptz');
  const rpcMetadata = () => db.query("SELECT proacl::text,proowner,prosecdef,proconfig FROM pg_proc WHERE oid='public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text)'::regprocedure");
  const priorMetadata = (await rpcMetadata()).rows;
  await db.exec(await readFile(new URL('../../supabase/changes/consultation_retained_closed_lots.sql', import.meta.url), 'utf8'));
  assert.deepEqual((await rpcMetadata()).rows, priorMetadata, 'listing preserves invoker security, grants and execution settings');
  for (const n of [100, 101, 102, 103, 104, 105, 106, 107, 108]) await addBatch(n);
  await addLot(200, 100); // Unstarted/null states, no piece table or readings.
  await addLot(201, 101, { status: 'blocked', currentStatus: 'pending' });
  await addLot(202, 102, { status: 'closed', currentStatus: 'completed' });
  await addLot(203, 103, { status: 'in_progress', currentStatus: 'completed' });
  await addLot(204, 104, { status: 'SHIPPED ', currentStatus: 'pending' });
  await addLot(205, 105, { status: 'cancelled' });
  await addLot(206, 105, { status: 'canceled' });
  await addLot(207, 106, { status: 'closed' });
  await addLot(208, 106, { status: 'rework' }); // Mixed children show one batch.
  await addLot(209, 107, { status: 'pending', cell: null, routeCell: 'A' }); // Unstarted planned route.
  await addLot(210, 108, { status: 'closed' });
  await addLot(211, 108, { status: 'in_progress', cell: 'B' }); // Invisible open sibling must not qualify the batch.
  await addBatch(109, { sector: 901 }); await addLot(212, 109, { sector: 901 });
  await addLot(213, null, { status: 'imported', code: '947001' });
  await addBatch(110, { sector: 901 }); await addLot(214, 110); // Invisible parent must not qualify or fall back.
  await addBatch(111, { status: 'completed' }); await addLot(215, 111, { status: 'replacement' }); // Import completion does not decide production lifecycle.
  await addBatch(112); // No production children: not an ongoing production lot.
  for (const n of [947002,947003,947004]) await addLot(n, null, { status: 'open', code: String(n) });
  await addLot(216, 9999); // Broken historical relationship is not a PCP import.

  await check('consultation-only role sees unstarted, blocked, mixed and planned-route children without traceability', async () => {
    await select();
    const result = await rows();
    assert.deepEqual(new Set(result.filter(row => row.kind === 'general_lot').map(row => row.id)), new Set([100,101,103,106,107,111].map(id)));
    assert.ok(result.every(row => row.kind === 'general_lot' && row.code === '001234'));
    assert.equal(result.filter(row => row.id === id(106)).length, 1);
    assert.ok(!result.some(row => row.id === id(108)), 'invisible open sibling must not reveal batch');
  });
  await check('only finalized identified PCP imports qualify, independently of filename and production completion', async () => {
    await db.exec('RESET ROLE');
    const invalidStates = ['pending','parsed','processing','importing','error','failed','failed_validation','duplicated','cancelled','canceled',null,''];
    for (const [i, status] of invalidStates.entries()) {
      await addBatch(600 + i, { status }); await addLot(1600 + i, 600 + i, { status: 'in_progress' });
    }
    for (const [i, code] of [null,'','  '].entries()) {
      await addBatch(620 + i, { code }); await addLot(1620 + i, 620 + i);
    }
    await addBatch(630, { status: 'imported', filename: null }); await addLot(1630, 630);
    await addBatch(631, { status: ' PROCESSED ' }); await addLot(1631, 631);
    await select();
    const result = await rows();
    assert.deepEqual(result.filter(row => Number(row.id.slice(-12)) >= 600).map(row => row.id), [631,630].map(id));
    assert.equal(result.find(row => row.id === id(630)).context, null);
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM public.production_lots WHERE id BETWEEN $1 AND $2', [id(1600), id(1631)]);
    await db.query('DELETE FROM public.promob_import_batches WHERE id BETWEEN $1 AND $2', [id(600), id(631)]);
  });
  await check('standalone test orders, orphans and missing parents never become quick cards', async () => {
    await select();
    const result = await rows();
    assert.ok(!result.some(row => ['947001','947002','947003','947004'].includes(row.code)));
    for (const n of [213,214,216,947002,947003,947004]) assert.ok(!result.some(row => row.id === id(n)));
    assert.ok(result.every(row => row.kind === 'general_lot'));
  });
  await check('terminal primary statuses and absent-status fallbacks exclude every terminal state', async () => {
    await db.exec('RESET ROLE');
    for (const [i, state] of ['completed','closed','shipped','cancelled','canceled'].entries()) {
      await addBatch(300 + i); await addLot(400 + i, 300 + i, { status: ` ${state.toUpperCase()} `, currentStatus: 'pending' });
      await addBatch(310 + i); await addLot(410 + i, 310 + i, { status: i % 2 ? '  ' : null, currentStatus: state });
    }
    await select();
    assert.ok((await rows()).every(row => Number(row.id.slice(-12)) < 300));
  });
  await check('retained production closures override stale open children and leave ordinary imports available', async () => {
    await db.exec('RESET ROLE');
    for (const n of [640,641,642,643]) { await addBatch(n); await addLot(n+1000,n,{status:'planned'}); }
    await db.query('UPDATE public.promob_import_batches SET production_archived=true WHERE id=$1',[id(640)]);
    await db.query('UPDATE public.promob_import_batches SET production_closed_at=now() WHERE id=$1',[id(641)]);
    await db.query('UPDATE public.promob_import_batches SET production_archived=false WHERE id=$1',[id(642)]);
    await select(); const result=await rows();
    assert.ok(!result.some(row=>[id(640),id(641)].includes(row.id)), 'completed/administratively closed PCP batches are absent from open cards');
    assert.ok(result.some(row=>row.id===id(642)) && result.some(row=>row.id===id(643)), 'false/null archive flags do not hide open lots');
    await db.exec('RESET ROLE');
    assert.equal((await db.query('SELECT count(*)::int n FROM public.promob_import_batches WHERE id=ANY($1::uuid[])',[[id(640),id(641)]])).rows[0].n,2,'closed imports remain retained');
    await db.query('DELETE FROM public.production_lots WHERE id BETWEEN $1 AND $2',[id(1640),id(1643)]);
    await db.query('DELETE FROM public.promob_import_batches WHERE id BETWEEN $1 AND $2',[id(640),id(643)]);
  });
  await check('explicit open lifecycle survives stale completed or shipped progress aliases', async () => {
    await db.exec('RESET ROLE');
    const states = ['in_progress', 'blocked', 'waiting_packaging', 'rework', 'replacement'];
    for (const [i, state] of states.entries()) {
      await addBatch(330 + i); await addLot(430 + i, 330 + i, { status: state, currentStatus: i % 2 ? 'shipped' : 'completed' });
    }
    await select();
    const result = await rows();
    for (let i = 0; i < states.length; i++) assert.ok(result.some(row => row.id === id(330 + i)), states[i]);
    await db.exec('RESET ROLE');
    await db.query('DELETE FROM public.production_lots WHERE id BETWEEN $1 AND $2', [id(430), id(434)]);
    await db.query('DELETE FROM public.promob_import_batches WHERE id BETWEEN $1 AND $2', [id(330), id(334)]);
  });
  await check('sector switch returns only the selected workspace and does not leak invisible parent metadata', async () => {
    await select(1, 901); const result = await rows();
    assert.deepEqual(result.map(row => row.id), [id(109)]);
    await select();
    const resultInFirstSector = await rows();
    assert.ok(!resultInFirstSector.some(row => row.id === id(110) || row.id === id(214)));
    assert.ok(!resultInFirstSector.some(row => row.context?.includes('arquivo-110')));
  });
  await check('denied, inactive, unauthenticated and absent or unauthorized workspace calls fail closed', async () => {
    for (const [profile, sector] of [[2,900],[3,900],[null,900],[1,null],[1,999]]) {
      await select(profile, sector);
      await assert.rejects(rows(), /ACCESS_DENIED/);
    }
    await select();
    await db.query("SELECT set_config('request.headers',$1,false)", [JSON.stringify({ 'x-client-info': 'acprod-workspace/invalid' })]);
    await assert.rejects(rows(), /WORKSPACE_INVALID_CONTEXT/);
  });
  await check('cursor pages retain duplicate display codes and timestamp ties without repeats or omissions', async () => {
    await db.exec('RESET ROLE');
    for (let n = 500; n < 531; n++) { await addBatch(n); await addLot(1000 + n, n); }
    await addBatch(532, { createdAt: null }); await addLot(1532, 532);
    await addLot(530, null); // Same UUID in legacy table must not add another card.
    await select();
    const seen = []; let cursor = null;
    for (;;) {
      const page = await rows(12, cursor); seen.push(...page);
      if (page.length < 12) break;
      cursor = page.at(-1);
    }
    assert.equal(seen.length, 38);
    assert.equal(new Set(seen.map(row => `${row.kind}:${row.id}`)).size, 38);
    assert.equal(seen.at(-1).id, id(532));
    assert.deepEqual(seen.filter(row => row.id === id(530)).map(row => row.kind), ['general_lot']);
    assert.ok(seen.filter(row => row.kind === 'general_lot').every(row => row.code === '001234'));
  });
  await check('refresh reflects closing and reopening without relying on import state or detail reads', async () => {
    assert.ok((await allRows()).some(row => row.id === id(100)));
    await db.exec('RESET ROLE');
    await db.query("UPDATE public.production_lots SET status='closed',current_status='completed' WHERE id=$1", [id(200)]);
    await select(); assert.ok(!(await allRows()).some(row => row.id === id(100)));
    await db.exec('RESET ROLE');
    await db.query("UPDATE public.production_lots SET status='blocked' WHERE id=$1", [id(200)]);
    await select();
    assert.ok((await allRows()).some(row => row.id === id(100)));
  });
  await check('page arguments are bounded and validated on the server', async () => {
    await select();
    for (const limit of [null,0,-1,32,1000]) await assert.rejects(rows(limit), /INVALID_PAGE/);
    await assert.rejects(db.query('SELECT * FROM public.list_order_consultation_lots_v1(12,NULL,$1,NULL)', [id(100)]), /INVALID_PAGE/);
    await assert.rejects(db.query("SELECT * FROM public.list_order_consultation_lots_v1(12,now(),$1,'piece')", [id(100)]), /INVALID_PAGE/);
    await assert.rejects(db.query("SELECT * FROM public.list_order_consultation_lots_v1(12,'infinity',$1,'lot')", [id(100)]), /INVALID_PAGE/);
  });
  await check('migration leaves all RLS policies intact and exposes only a stable invoker read', async () => {
    await db.exec('RESET ROLE');
    const policies = (await db.query('SELECT schemaname,tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies ORDER BY schemaname,tablename,policyname')).rows;
    assert.deepEqual(policies, beforePolicies);
    const metadata = (await db.query("SELECT prosecdef,provolatile,proconfig FROM pg_proc WHERE oid='public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text)'::regprocedure")).rows[0];
    assert.equal(metadata.prosecdef, false); assert.equal(metadata.provolatile, 's'); assert.deepEqual(metadata.proconfig, ['search_path=pg_catalog']);
    await db.exec('SET ROLE anon'); await assert.rejects(rows(), /permission denied/);
  });
  console.log(`${checks} ongoing lot database checks passed. No external database was used.`);
} finally { await db.close(); }
