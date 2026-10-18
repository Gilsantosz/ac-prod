import { readFile, readdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Isolated PostgreSQL. Production baselines are checked verbatim; no remote connection.
const db = new PGlite();
const root = new URL('../../', import.meta.url);
const read = name => readFile(new URL(name, root), 'utf8');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
let checks = 0;
const check = async (name, fn) => { await fn(); checks++; console.log(`PASS ${name}`); };
const value = async (sql, params=[]) => Object.values((await db.query(sql,params)).rows[0])[0];
const refresh = () => value('SELECT public.refresh_pcp_batch_progress($1)',[id(10)]);
const integrity = () => value('SELECT public.calcular_integridade_do_lote_impl($1)',[id(20)]);
const metadata = () => db.query(`SELECT oid::regprocedure::text signature,md5(pg_get_functiondef(oid)) hash,proacl::text acl,proowner,prosecdef,proconfig
 FROM pg_proc WHERE oid IN('public.refresh_pcp_batch_progress(uuid)'::regprocedure,'public.calcular_integridade_do_lote_impl(uuid)'::regprocedure) ORDER BY 1`);
const stage = (required, completed, replacement=0) => ({stage_code:'cut',required_pieces:required,effective_completed_pieces:completed,remaining_pieces:required-completed,replacement_pending_pieces:replacement});
const progress = async (lots,complete=false) => {
  const entries=Object.entries(lots).map(([n,v])=>[id(Number(n)),v]);
  const stages=entries.flatMap(([,v])=>v);
  await db.query("SELECT set_config('test.progress',$1,false)",[JSON.stringify({batch_completed:complete,batch_stages:stages,lot_stages:Object.fromEntries(entries)})]);
};
const reset = async () => {
  await db.exec('TRUNCATE public.production_pieces,public.replacement_orders,public.rework_orders,public.production_lots,public.promob_import_batches');
  await db.query("INSERT INTO public.promob_import_batches(id) VALUES($1)",[id(10)]);
  await db.query("INSERT INTO public.production_lots(id,lot_code) VALUES($1,'SYNTHETIC-1'),($2,'SYNTHETIC-2')",[id(20),id(21)]);
  await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,route_steps,completed_steps,status,packaging_status) VALUES($1,$2,$3,ARRAY['cut','edge','packaging'],ARRAY['cut','edge','packaging'],'completed','packed'),($4,$2,$3,ARRAY['cut','edge','packaging'],ARRAY[]::text[],'planned','pending')",[id(100),id(20),id(10),id(101)]);
  await progress({20:[stage(2,1)]});
};
try {
  await db.exec(`CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role;
    CREATE SCHEMA private; CREATE SCHEMA sector_workspace;
    CREATE TABLE public.production_pieces(id uuid PRIMARY KEY,lot_id uuid,pcp_import_batch_id uuid,is_replacement boolean DEFAULT false,
      route_steps text[],completed_steps text[],status text,is_blocked boolean DEFAULT false,rework_status text,replacement_status text,packaging_status text,
      requires_cut boolean,requires_edge boolean,requires_cnc boolean,requires_joinery boolean,manual_joinery boolean,requires_separation boolean,requires_packaging boolean);
    CREATE TABLE public.production_lots(id uuid PRIMARY KEY,lot_code text);
    CREATE TABLE public.replacement_orders(id uuid PRIMARY KEY,original_piece_id uuid,replacement_piece_id uuid,lot_id uuid,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz);
    CREATE TABLE public.rework_orders(id uuid PRIMARY KEY,original_piece_id uuid,status text);
    CREATE TABLE public.production_stage_policies(stage_code text PRIMARY KEY,traceable_collection_required boolean);
    INSERT INTO public.production_stage_policies VALUES('cut',true),('edge',true),('packaging',true),('shipping',true);
    CREATE TABLE public.routing_steps(code text,name text,active boolean,sequence integer,created_at timestamptz);
    INSERT INTO public.routing_steps(code,name) VALUES('cut','Corte'),('edge','Borda'),('packaging','Embalagem');
    CREATE TABLE public.promob_import_batches(id uuid PRIMARY KEY,total_parts bigint,completed_parts bigint,pending_parts bigint,total_operations bigint,completed_operations bigint,progress_percent numeric);
    CREATE VIEW sector_workspace.production_pieces AS SELECT * FROM public.production_pieces;
    CREATE VIEW sector_workspace.production_lots AS SELECT * FROM public.production_lots;
    CREATE VIEW sector_workspace.replacement_orders AS SELECT * FROM public.replacement_orders;
    CREATE VIEW sector_workspace.rework_orders AS SELECT * FROM public.rework_orders;
    CREATE FUNCTION public.canonicalize_production_route(steps text[]) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
      SELECT coalesce(array_agg(DISTINCT lower(s)) FILTER(WHERE s IS NOT NULL),'{}'::text[]) FROM unnest(coalesce(steps,'{}'::text[])) s $$;
    CREATE FUNCTION public.get_lot_route_stage_progress(uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$SELECT current_setting('test.progress')::jsonb$$;
  `);
  await db.exec(await read('tests/external-reconciliation/fixtures/production_piece_accounting_for_scope.sql'));
  await db.exec(await read('tests/external-reconciliation/fixtures/normalize_route_step_code.sql'));
  for (const name of ['refresh_pcp_batch_progress','calcular_integridade_do_lote_impl','enforce_piece_route_state_external_packaging','sync_pcp_batch_progress_from_piece_external_packaging']) {
    await db.exec(await read(`tests/external-reconciliation/fixtures/${name}.sql`));
  }
  for (const signature of ['refresh_pcp_batch_progress(uuid)','calcular_integridade_do_lote_impl(uuid)','enforce_piece_route_state()','sync_pcp_batch_progress_from_piece()']) {
    await db.exec(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC,anon,authenticated,service_role; GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`);
  }
  const before=(await metadata()).rows;
  await reset();
  await check('baseline reproduces partial order undercount and global-union bottleneck loss',async()=>{
    assert.equal((await refresh()).completed_parts,0);
    const old=await integrity();assert.equal(old.pending_pieces,1);assert.equal(old.bottleneck,'Nenhum');
  });
  const migrationName=(await readdir(new URL('supabase/migrations/',root))).filter(name=>name.endsWith('_official_missing_partial_progress.sql')).sort().at(-1);
  assert.ok(migrationName,'Guarded migration exists');
  const migration=await read(`supabase/migrations/${migrationName}`);
  await db.exec(migration);
  const patched=(await metadata()).rows;
  console.log(JSON.stringify({patchedDefinitions:patched}));
  await check('migration preserves ACL, owner, security mode and search path',async()=>{
    assert.deepEqual(patched.map(({hash,...v})=>v),before.map(({hash,...v})=>v));
  });
  await check('partially complete order credits completed root and leaves missing root pending',async()=>{
    const result=await refresh();assert.equal(result.total_parts,2);assert.equal(result.completed_parts,1);assert.equal(result.pending_parts,1);
    assert.equal(result.total_operations,2);assert.equal(result.completed_operations,1);assert.equal(result.progress_percent,50);
  });
  await check('one completed piece cannot hide another piece pending stage',async()=>{
    const result=await integrity();assert.equal(result.approved_pieces,1);assert.equal(result.pending_pieces,1);
    assert.match(result.bottleneck,/\(1 peças\)/);assert.notEqual(result.most_pending_stage,'Nenhuma');assert.equal(result.can_close,false);
  });
  await check('special routed stages remain visible in the pending bottleneck',async()=>{
    await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['canal'],completed_steps=ARRAY[]::text[] WHERE id=$1",[id(101)]);
    const result=await integrity();assert.equal(result.most_pending_stage,'canal');assert.equal(result.bottleneck,'canal (1 peças)');
    await reset();
  });
  await check('canonical requested replacement remains pending and blocks lot closure',async()=>{
    await db.query("UPDATE public.production_pieces SET status='replacement_requested',replacement_status='requested' WHERE id=$1",[id(101)]);
    await db.query("INSERT INTO public.replacement_orders(id,original_piece_id,lot_id,status) VALUES($1,$2,$3,'requested')",[id(300),id(101),id(20)]);
    await progress({20:[stage(2,1,1)]});
    const result=await refresh();assert.equal(result.completed_parts,1);assert.equal(result.pending_parts,1);
    const state=await integrity();assert.equal(state.has_open_replacements,true);assert.equal(state.can_close,false);
  });
  await check('open replacement cannot inherit its original completed stages',async()=>{
    await db.query("UPDATE public.production_pieces SET completed_steps=route_steps WHERE id=$1",[id(101)]);
    assert.equal((await refresh()).completed_parts,1);
  });
  await check('completed replacement is counted once per original logical root',async()=>{
    await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,is_replacement,route_steps,completed_steps,status,packaging_status) VALUES($1,$2,$3,true,ARRAY['cut','edge','packaging'],ARRAY['cut','edge','packaging'],'completed','packed')",[id(102),id(20),id(10)]);
    await db.query("UPDATE public.replacement_orders SET replacement_piece_id=$1,status='completed' WHERE id=$2",[id(102),id(300)]);
    await progress({20:[stage(2,2)]},true);
    const result=await refresh();assert.equal(result.total_parts,2);assert.equal(result.completed_parts,2);assert.equal(result.pending_parts,0);
  });
  await check('unfinished replacement leaf stays pending even with completed route data',async()=>{
    await db.query("UPDATE public.replacement_orders SET status='in_production' WHERE id=$1",[id(300)]);
    await progress({20:[stage(2,1,1)]});
    assert.equal((await refresh()).completed_parts,1);
  });
  await check('manual aggregate credit for a complete child order is preserved in a partial batch',async()=>{
    await reset();
    await db.exec("UPDATE public.production_pieces SET completed_steps='{}',status='planned',packaging_status='pending'");
    await db.query("INSERT INTO public.production_pieces(id,lot_id,pcp_import_batch_id,route_steps,completed_steps,status) VALUES($1,$2,$3,ARRAY['cut'],ARRAY[]::text[],'planned')",[id(103),id(21),id(10)]);
    await progress({20:[stage(2,2)],21:[stage(1,0)]});
    const result=await refresh();assert.equal(result.total_parts,3);assert.equal(result.completed_parts,2);assert.equal(result.pending_parts,1);
  });
  await check('non-traceable stages do not create false per-root pending work',async()=>{
    await reset();await db.exec("UPDATE public.production_stage_policies SET traceable_collection_required=false WHERE stage_code='packaging'");
    await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','edge'] WHERE id=$1",[id(101)]);
    assert.equal((await refresh()).completed_parts,2);
    await db.exec("UPDATE public.production_stage_policies SET traceable_collection_required=true WHERE stage_code='packaging'");
  });
  await check('explicit routes take precedence over stale requires flags',async()=>{
    await reset();await db.query("UPDATE public.production_pieces SET requires_cnc=true WHERE id=$1",[id(100)]);
    assert.equal((await refresh()).completed_parts,1);
  });
  await check('shipping remains pending when its actual route and collection policy require it',async()=>{
    await reset();await db.query("UPDATE public.production_pieces SET route_steps=array_append(route_steps,'shipping') WHERE id=$1",[id(100)]);
    assert.equal((await refresh()).completed_parts,0);
  });
  await check('special routed stages remain pending even when standard aggregate reports complete',async()=>{
    await reset();await db.query("UPDATE public.production_pieces SET route_steps=ARRAY['Corte','sorrento','canal'],completed_steps=ARRAY['cut'] WHERE id=$1",[id(100)]);
    await progress({20:[stage(2,2)]},true);
    const pending=await refresh();assert.equal(pending.completed_parts,1);assert.equal(pending.pending_parts,1);assert.equal(pending.batch_completed,false);
    await db.query("UPDATE public.production_pieces SET completed_steps=ARRAY['cut','sorrento','canal'] WHERE id=$1",[id(100)]);
    const done=await refresh();assert.equal(done.completed_parts,2);assert.equal(done.pending_parts,0);assert.equal(done.batch_completed,true);
  });
  await check('an empty route does not become a completed unit through empty aggregates',async()=>{
    await reset();await db.query("UPDATE public.production_pieces SET route_steps=ARRAY[]::text[],completed_steps=ARRAY[]::text[] WHERE id=$1",[id(100)]);
    await progress({20:[stage(2,2)]},true);
    const result=await refresh();assert.equal(result.completed_parts,1);assert.equal(result.pending_parts,1);assert.equal(result.batch_completed,false);
  });
  await check('cancelled logical roots do not inflate pending counts',async()=>{
    await reset();await db.query("UPDATE public.production_pieces SET status='cancelled' WHERE id=$1",[id(101)]);
    const result=await refresh();assert.equal(result.total_parts,1);assert.equal(result.completed_parts,1);assert.equal(result.pending_parts,0);
  });
  await check('guard refuses changed dependent trigger without applying function changes',async()=>{
    await db.exec('ALTER FUNCTION public.enforce_piece_route_state() SET lock_timeout TO \'1s\'');
    await assert.rejects(db.exec(migration),/OFFICIAL_MISSING_DEPENDENCY_CHANGED/);await db.exec('ROLLBACK');
    assert.deepEqual((await metadata()).rows,patched);
    await db.exec('ALTER FUNCTION public.enforce_piece_route_state() RESET lock_timeout');
  });
  const rollback=await read(`supabase/rollbacks/${migrationName}`);
  await check('rollback refuses source drift and retains all rows',async()=>{
    const rowSnapshot=await value('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p');
    await db.exec("ALTER FUNCTION public.refresh_pcp_batch_progress(uuid) SET lock_timeout TO '1s'");
    await assert.rejects(db.exec(rollback),/OFFICIAL_MISSING_ROLLBACK_DRIFT/);await db.exec('ROLLBACK');
    assert.deepEqual(await value('SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM public.production_pieces p'),rowSnapshot);
    await db.exec('ALTER FUNCTION public.refresh_pcp_batch_progress(uuid) RESET lock_timeout');
  });
  await check('rollback is idempotent and restores exact production source and metadata',async()=>{
    await db.exec(rollback);assert.deepEqual((await metadata()).rows,before);
    await db.exec(rollback);assert.deepEqual((await metadata()).rows,before);
  });
  console.log(JSON.stringify({checks,isolatedPostgreSQL:true,productionMutations:0}));
} finally { await db.close(); }
