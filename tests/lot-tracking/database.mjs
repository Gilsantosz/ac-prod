import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';

// Embedded Postgres only. This runner accepts no database URL or credentials.
const db = new PGlite();
const root = new URL('../../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const uid = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sectorA = uid(1), sectorB = uid(2), admin = uid(3), operator = uid(4);
const batchA = uid(10), batchB = uid(11), lotA = uid(20), lotB = uid(21);
const piece = n => uid(100 + n);
let checks = 0;
const value = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
const scope = async (sector = sectorA, user = admin) => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role','authenticated',false),set_config('request.headers',$2,false)", [user, JSON.stringify({ 'x-client-info': `acprod-workspace/1/${sector}` })]);
  await db.exec('SET ROLE authenticated');
};
const denied = async fn => {
  await db.exec('SAVEPOINT denied_case');
  try { await assert.rejects(fn, /WORKSPACE_|permission denied/); checks++; }
  finally { await db.exec('ROLLBACK TO SAVEPOINT denied_case;RELEASE SAVEPOINT denied_case'); }
};
const metadata = () => db.query(`SELECT p.oid::regprocedure::text signature,p.prosecdef,p.proowner,p.proacl,p.proconfig
 FROM pg_proc p WHERE p.oid IN ('public.get_general_lot_tracking_base(uuid,integer)'::regprocedure,
 'public.get_lot_route_metrics_bundle_v1(uuid)'::regprocedure) ORDER BY 1`);
const base = id => value('SELECT public.get_general_lot_tracking_base($1,1)', [id]);
const route = id => value('SELECT public.get_lot_route_metrics_bundle_v1($1)', [id]);
try {
  await db.exec(await read('tests/lot-tracking/schema.sql'));
  await db.exec(`
 CREATE FUNCTION private.sector_is_admin() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$SELECT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active AND role='admin')$$;
 CREATE FUNCTION private.ws_infer_sector(relation text,row_data jsonb) RETURNS uuid LANGUAGE sql STABLE AS $$SELECT NULL::uuid$$;
 CREATE FUNCTION private.assert_sector_global_read() RETURNS void LANGUAGE plpgsql STABLE AS $$BEGIN IF auth.uid() IS NULL THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED' USING errcode='42501';END IF; PERFORM private.ws_requested_sector();END$$;
 CREATE FUNCTION public.current_profile_has_global_cell_access() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT private.sector_is_admin()$$;
 CREATE FUNCTION public.current_profile_readable_lot_ids() RETURNS SETOF uuid LANGUAGE sql STABLE SECURITY DEFINER AS $$SELECT id FROM public.production_lots WHERE private.sector_is_admin() OR id::text=current_setting('test.allowed_lot',true)$$;
 CREATE FUNCTION public.current_profile_readable_order_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$SELECT NULL::uuid WHERE false$$;
 CREATE FUNCTION public.current_profile_readable_recorded_piece_ids() RETURNS SETOF uuid LANGUAGE sql STABLE AS $$SELECT NULL::uuid WHERE false$$;
 CREATE FUNCTION public.current_profile_readable_cell_names() RETURNS SETOF text LANGUAGE sql STABLE AS $$SELECT 'Corte'::text$$;
 `);
  await db.exec(await read('tests/lot-tracking/workspace.sql'));
  for (const table of ['production_pieces','production_lots','production_stage_readings','promob_import_batches','replacement_orders','manual_production_records']) {
    await db.exec(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;
 CREATE POLICY workspace_selected_read ON public.${table} AS RESTRICTIVE FOR SELECT TO authenticated USING(private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'${table}',to_jsonb(${table}.*)));
 CREATE POLICY permitted_read ON public.${table} FOR SELECT TO authenticated USING((SELECT auth.uid()) IS NOT NULL);
 CREATE VIEW sector_workspace.${table} WITH(security_barrier=true,security_invoker=true) AS SELECT r.* FROM public.${table} r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'${table}',to_jsonb(r.*));`);
  }
  await db.exec(`DROP POLICY permitted_read ON public.production_pieces;
 CREATE POLICY permitted_read ON public.production_pieces FOR SELECT TO authenticated USING((SELECT public.current_profile_has_global_cell_access()) OR lot_id IN(SELECT public.current_profile_readable_lot_ids()));
 CREATE FUNCTION public.get_authorized_tracking_group_snapshots(uuid[]) RETURNS TABLE(pcp_import_batch_id uuid,piece_groups jsonb) LANGUAGE sql STABLE AS $$SELECT s.pcp_import_batch_id,s.piece_groups FROM private.collection_tracking_group_snapshots s WHERE false$$;
 GRANT USAGE ON SCHEMA auth,private,sector_workspace,public TO authenticated;
 GRANT SELECT ON ALL TABLES IN SCHEMA public,sector_workspace,private TO authenticated;`);
  for (const [file, names] of [
    ['20260728143000_flexible_routes_optional_finish_stages.sql', ['normalize_production_name']],
    ['20260728145000_optimize_route_stage_progress.sql', ['canonical_production_stage_name','canonicalize_production_route']],
    ['057_fix_piece_route_helper_search_path.sql', ['piece_requires_routing_step']],
  ]) {
    const source = await read(`supabase/migrations/${file}`);
    for (const name of names) {
      const definition = name === 'piece_requires_routing_step' ? source : source.match(new RegExp(`create or replace function public\\.${name}[\\s\\S]*?\\$function\\$;`, 'i'))?.[0];
      assert(definition, name); await db.exec(definition);
    }
  }
  await db.exec(await read('tests/lot-tracking/baseline.sql'));
  await db.exec(`REVOKE ALL ON FUNCTION public.get_general_lot_tracking_base(uuid,integer),public.get_lot_route_metrics_bundle_v1(uuid),public.production_piece_accounting_for_scope(uuid,uuid) FROM PUBLIC;
 GRANT EXECUTE ON FUNCTION public.get_general_lot_tracking_base(uuid,integer),public.get_lot_route_metrics_bundle_v1(uuid),public.production_piece_accounting_for_scope(uuid,uuid) TO authenticated,service_role;`);
  await db.query("INSERT INTO public.profiles VALUES($1,'admin',true),($2,'operator',true)", [admin,operator]);
  await db.query('INSERT INTO public.sectors VALUES($1,true),($2,true)', [sectorA,sectorB]);
  await db.query('INSERT INTO public.sector_profiles VALUES($1,$2)', [sectorA,operator]);
  for (const [bid,lid,sid] of [[batchA,lotA,sectorA],[batchB,lotB,sectorB]]) {
    await db.query("INSERT INTO public.promob_import_batches(id,general_lot_code,file_name,status,created_at) VALUES($1,$2,'SYNTHETIC.csv','imported',now())", [bid,bid]);
    await db.query("INSERT INTO public.production_lots(id,pcp_import_batch_id,lot_code,status,created_at) VALUES($1::uuid,$2,($1::uuid)::text,'in_progress',now())", [lid,bid]);
    await db.query("INSERT INTO private.ws_ownership VALUES('promob_import_batches',$1,$3),('production_lots',$2,$3)", [bid,lid,sid]);
  }
  // Exact multiplicity, optional routes, pending/completed replacements and
  // replacements in another batch of the same sector.
  for (let n=0;n<30;n++) {
    const bid = n<25 ? batchA : batchB, lid = n<25 ? lotA : lotB, sid = n<25 ? sectorA : sectorB;
    await db.query(`INSERT INTO public.production_pieces(id,pcp_import_batch_id,lot_id,is_replacement,requires_cut,requires_edge,requires_cnc,requires_joinery,manual_joinery,route_steps,completed_steps,status,rework_status,replacement_status)
 VALUES($1,$2,$3,false,true,$4,false,false,false,$5,$6,$7,'none','none')`, [piece(n),bid,lid,n%2===0,n%3===0?['Corte','Furação']:['cut','edge'],n%4===0?['cut','edge']:['cut'],n===24?'cancelled':'approved']);
    await db.query("INSERT INTO private.ws_ownership VALUES('production_pieces',$1,$2)", [piece(n),sid]);
  }
  await db.query("INSERT INTO public.promob_import_batches(id,status,created_at) VALUES($1,'imported',now())", [uid(12)]);
  await db.query("INSERT INTO private.ws_ownership VALUES('promob_import_batches',$1,$2)", [uid(12),sectorA]);
  for (const [n,original,bid,done] of [[40,0,batchA,true],[41,1,uid(12),false],[42,40,batchA,true]]) {
    await db.query("INSERT INTO public.production_pieces(id,pcp_import_batch_id,lot_id,is_replacement,original_piece_id,route_steps,completed_steps,status) VALUES($1,$2,$3,true,$4,ARRAY['cut','edge'],$5,'approved')", [piece(n),bid,lotA,piece(original),done?['cut','edge']:['cut']]);
    await db.query("INSERT INTO private.ws_ownership VALUES('production_pieces',$1,$2)", [piece(n),sectorA]);
    await db.query("INSERT INTO public.replacement_orders(id,original_piece_id,replacement_piece_id,status,created_at,updated_at) VALUES($1,$2,$3,$4,now(),now())", [uid(300+n),piece(original),piece(n),done?'completed':'in_production']);
    await db.query("INSERT INTO private.ws_ownership VALUES('replacement_orders',$1,$2)", [uid(300+n),sectorA]);
  }
  await db.query("INSERT INTO public.replacement_orders(id,original_piece_id,status,created_at) VALUES($1,$2,'requested',now())", [uid(390),piece(2)]);
  await db.query("INSERT INTO private.ws_ownership VALUES('replacement_orders',$1,$2)", [uid(390),sectorA]);
  await db.query("INSERT INTO public.manual_production_records(id,pcp_import_batch_id,stage_code,traceability_type,status,quantity) VALUES($1,$2,'joinery','aggregate_untraceable','approved',4)", [uid(400),batchA]);
  await db.query("INSERT INTO private.ws_ownership VALUES('manual_production_records',$1,$2)", [uid(400),sectorA]);
  await db.exec("INSERT INTO public.production_stage_policies(stage_code,traceable_collection_required,manual_quantity_allowed) VALUES('cut',true,false),('edge',true,false),('drill',true,false),('cnc',true,false),('joinery',true,true),('separation',false,false),('packaging',false,false)");
  // A second lot in the selected batch exercises cell/lot restrictions
  // independently from the selected-sector filter.
  await db.query("INSERT INTO public.production_lots(id,pcp_import_batch_id,status,created_at) VALUES($1,$2,'in_progress',now())", [uid(22),batchA]);
  await db.query("INSERT INTO private.ws_ownership VALUES('production_lots',$1,$2)", [uid(22),sectorA]);
  await db.query("INSERT INTO public.production_pieces(id,pcp_import_batch_id,lot_id,is_replacement,route_steps,completed_steps,status) VALUES($1,$2,$3,false,ARRAY['cut'],ARRAY['cut'],'approved')", [piece(43),batchA,uid(22)]);
  await db.query("INSERT INTO private.ws_ownership VALUES('production_pieces',$1,$2)", [piece(43),sectorA]);
  for (let n=0;n<6;n++) {
    const sid=n<3?sectorA:sectorB, lid=n<3?lotA:lotB;
    await db.query("INSERT INTO public.production_stage_readings(id,lot_id,cell_name,step_name,status,created_at) VALUES($1,$2,'Corte','cut','approved',now()-($3::int*interval '10 minutes'))", [uid(500+n),lid,n]);
    await db.query("INSERT INTO private.ws_ownership VALUES('production_stage_readings',$1,$2)", [uid(500+n),sid]);
  }
  const baselineMetadata = (await metadata()).rows;
  const policies = (await db.query("SELECT * FROM pg_policies ORDER BY tablename,policyname")).rows;
  // now() is identical across both implementations; compare full JSON.
  await db.exec('BEGIN');
  const before = [];
  for (const [sid,user,bid] of [[sectorA,admin,batchA],[sectorB,admin,batchB],[sectorA,operator,batchA],[sectorA,admin,batchB],[sectorA,admin,null]]) {
    await scope(sid,user);
    await db.query("SELECT set_config('test.allowed_lot',$1,false)",[lotA]);
    before.push({sid,user,bid,base:await base(bid),route:await route(bid)});
  }
  await db.exec('RESET ROLE');
  const migration = await read('supabase/migrations/20261005033123_tracking_read_scope_latency.sql');
  await db.exec(migration); checks++;
  assert.deepEqual((await metadata()).rows,baselineMetadata); checks++;
  assert.deepEqual((await db.query("SELECT * FROM pg_policies ORDER BY tablename,policyname")).rows,policies); checks++;
  for (const sample of before) {
    await scope(sample.sid,sample.user);
    assert.deepEqual(await base(sample.bid),sample.base); checks++;
    assert.deepEqual(await route(sample.bid),sample.route); checks++;
  }
  await denied(()=>scope(sectorB,operator).then(()=>base(batchB)));
  await scope(sectorA,admin);
  await db.query("SELECT set_config('request.headers',$1,false)",[JSON.stringify({'x-client-info':'acprod-workspace/1/bad'})]);
  await denied(()=>route(batchA));
  await db.exec("RESET ROLE;SET ROLE anon");
  await denied(()=>base(batchA));
  await db.exec('RESET ROLE');
  assert.equal((await db.query('SELECT count(*)::int n FROM production_pieces')).rows[0].n,34); checks++;
  // Pré-seleção das reposições pelo índice da tabela base: mesmo JSON, metadados e políticas.
  const candidates = await read('supabase/migrations/20261106170000_lot_route_metrics_replacement_candidates.sql');
  await db.exec(candidates); checks++;
  assert.deepEqual((await metadata()).rows,baselineMetadata); checks++;
  assert.deepEqual((await db.query("SELECT * FROM pg_policies ORDER BY tablename,policyname")).rows,policies); checks++;
  for (const sample of before) {
    await scope(sample.sid,sample.user);
    assert.deepEqual(await route(sample.bid),sample.route); checks++;
  }
  await scope(sectorA,admin);
  await db.query("SELECT set_config('request.headers',$1,false)",[JSON.stringify({'x-client-info':'acprod-workspace/1/bad'})]);
  await denied(()=>route(batchA));
  await db.exec('RESET ROLE');
  await db.exec('SAVEPOINT candidates_rerun');
  await assert.rejects(()=>db.exec(candidates),/TRACKING_REPLACEMENT_SCOPE_SOURCE_CHANGED/); checks++;
  await db.exec('ROLLBACK TO SAVEPOINT candidates_rerun;RELEASE SAVEPOINT candidates_rerun');
  await assert.rejects(()=>db.exec(migration),/TRACKING_READ_SOURCE_CHANGED/); checks++;
  console.log(JSON.stringify({passed:true,checks,full_json_equivalence:true,sector_and_cell_restrictions_preserved:true,collection_writes:0}));
} catch (error) {
  console.error(JSON.stringify({passed:false,message:error.message,code:error.code,detail:error.detail}));
  process.exitCode=1;
} finally { await db.close(); }
