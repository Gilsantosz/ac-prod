import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
export const root = new URL('../../', import.meta.url);
export const read = path => readFile(new URL(path, root), 'utf8');
export const fixture = name => read(`tests/admin-batch-completion/fixtures/${name}`);
export const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const SECTOR = id(1), OTHER_SECTOR = id(2), ADMIN = id(900), ADMIN2 = id(901), OPERATOR = id(902), NULL_ROLE = id(903);
export const value = async (db, sql, args = []) => Object.values((await db.query(sql, args)).rows[0] || {})[0];
export const actor = async (db, uid = ADMIN, sector = SECTOR, role = 'authenticated') => {
  await db.exec('RESET ROLE');
  await db.query("SELECT set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claim.role',$2,false),set_config('test.sector',$3,false)", [uid || '', role, sector || '']);
  await db.exec(`SET ROLE ${role}`);
};
export const owner = db => db.exec('RESET ROLE');
export const own = (db, relation, resource, sector = SECTOR) => db.query('INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id) VALUES($1,$2,$3) ON CONFLICT(relation_name,resource_id) DO UPDATE SET sector_id=excluded.sector_id', [relation,resource,sector]);
export const rpc = (db, name, args = []) => value(db, `SELECT public.${name}(${args.map((_,i) => `$${i+1}`).join(',')})`, args);
export const migrationNames = ['20261021031041_admin_batch_production_completion.sql','20261021031132_admin_batch_completion_jobs.sql'];
export async function setup(database) {
  const db = database || new PGlite();
  await db.exec(await fixture('schema.sql'));
  const view = JSON.parse(await fixture('batch-view-snapshot.json'));
  for (const col of view.columns) await db.exec(`ALTER TABLE public.promob_import_batches ADD COLUMN IF NOT EXISTS "${col.name}" ${col.type}`);
  await db.exec('DROP VIEW sector_workspace.promob_import_batches');
  await db.exec(`CREATE VIEW sector_workspace.promob_import_batches WITH(security_barrier=true,security_invoker=true) AS ${view.definition};GRANT SELECT ON sector_workspace.promob_import_batches TO authenticated,service_role`);
  await db.exec(await read('tests/external-reconciliation/fixtures/normalize_route_step_code.sql'));
  const routeHelpers = await read('supabase/migrations/20260728145000_optimize_route_stage_progress.sql');
  await db.exec(routeHelpers.slice(0, routeHelpers.indexOf('create or replace function public.get_lot_route_stage_progress')));
  await db.exec(await read('supabase/migrations/057_fix_piece_route_helper_search_path.sql'));
  await db.exec(await read('tests/pcp-accounting/fixtures/accounting-before.sql'));
  await db.exec('REVOKE ALL ON FUNCTION public.production_piece_accounting_for_scope(uuid,uuid) FROM PUBLIC;GRANT EXECUTE ON FUNCTION public.production_piece_accounting_for_scope(uuid,uuid) TO service_role,authenticated');
  await db.exec(await read('supabase/migrations/20261020223335_pcp_accounting_point_replacement_scope.sql'));
  await db.exec(await read('tests/pcp-progress-point/fixtures/route-progress.sql'));
  await db.exec(await read('tests/pcp-progress-point/fixtures/refresh-before.sql'));
  await db.exec('REVOKE ALL ON FUNCTION public.refresh_pcp_batch_progress(uuid) FROM PUBLIC,anon,authenticated;GRANT EXECUTE ON FUNCTION public.refresh_pcp_batch_progress(uuid) TO service_role');
  await db.exec(await read('supabase/migrations/20261020225321_pcp_progress_point_scope.sql'));
  for(const name of ['enforce_piece_route_state','sync_pcp_batch_progress_from_piece','request_piece_replacement_impl','request_piece_replacement','validar_fluxo_da_peca','get_collection_route_stage_metrics','replacement_approval_guard']) await db.exec(await read(`tests/external-reconciliation/fixtures/${name}.sql`));
  await db.exec(await read('supabase/migrations/20261017202241_external_packaging_missing_list.sql'));
  // Build the state immediately before this rollout. Later reconciliation
  // migrations depend on the admin-completion installation being present.
  for(const name of (await readdir(new URL('supabase/migrations/',root))).filter(n=>n.includes('_external_packaging_') && n>'20261017202241_external_packaging_missing_list.sql' && n<migrationNames[0]).sort((a,b)=>(a.includes('close_replacements')?1:0)-(b.includes('close_replacements')?1:0)||a.localeCompare(b))) {try {await db.exec(await read('supabase/migrations/'+name));}catch(e){e.message=name+': '+e.message;throw e;}}
  const legacy = JSON.parse(await fixture('legacy-frontdoors.json'));
  for (const item of legacy) {
    await db.exec(item.definition);
    const signature = item.identity.includes('.') ? item.identity : `public.${item.identity}`;
    await db.exec(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC,anon,authenticated,service_role`);
    const roles = [...item.acl.matchAll(/(?:\{|,)(\w+)=X\/postgres/g)].map(m => m[1]).filter(x => x !== 'postgres');
    if (roles.length) await db.exec(`GRANT EXECUTE ON FUNCTION ${signature} TO ${roles.join(',')}`);
  }
  for (const name of ['private-external_packaging_authorize','private-has_external_packaging_evidence_v1','public-enforce_piece_route_state','private-external_packaging_summary','private-external_packaging_replacement_snapshot']) await db.exec(await fixture(`${name}.sql`));
  // Permission boundary is deliberately stricter than ADM in production: force the real guarded evidence exception.
  await db.exec(`CREATE FUNCTION public.can_manage_replacement_actions() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT false$$; CREATE FUNCTION public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$; CREATE TRIGGER enforce_replacement_permission BEFORE UPDATE OF status ON public.replacement_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_replacement_approval_permission()`);
  await db.exec(`CREATE TRIGGER enforce_piece_route_state BEFORE UPDATE OF completed_steps,current_stage,status,replacement_status ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION public.enforce_piece_route_state()`);
  await db.query('INSERT INTO public.sectors(id,name) VALUES($1,\'A\'),($2,\'B\')',[SECTOR,OTHER_SECTOR]);
  for (const [uid,role] of [[ADMIN,'admin'],[ADMIN2,'admin'],[OPERATOR,'operator'],[NULL_ROLE,'operator']]) {
    await db.query('INSERT INTO auth.users(id) VALUES($1)',[uid]);
    await db.query('INSERT INTO public.profiles(id,role,active,permissions) VALUES($1,$2,true,$3)',[uid,role,JSON.stringify({manage_external_packaging:true,view_order_consultation:true})]);
    await db.query('INSERT INTO private.test_sector_grants(profile_id,sector_id) VALUES($1,$2)',[uid,SECTOR]);
  }
  return db;
}
export async function family(db, n, count = 3, options = {}) {
  await owner(db);
  const batch=id(n),lot=id(n+10000),order=id(n+20000), sector=options.sector || SECTOR;
  await db.query("INSERT INTO promob_import_batches(id,general_lot_code,status,total_parts,completed_parts) VALUES($1,$2,'processed',$3,0)",[batch,`TEST-${n}`,count]);
  await db.query("INSERT INTO production_orders(id,order_code,status) VALUES($1,$2,'in_production')",[order,`ORDER-${n}`]);
  await db.query("INSERT INTO production_lots(id,order_id,production_order_id,lot_code,pcp_import_batch_id,status) VALUES($1,$2,$2,$3,$4,'in_progress')",[lot,order,`LOT-${n}`,batch]);
  for (const [rel,res] of [['promob_import_batches',batch],['production_orders',order],['production_lots',lot]]) await own(db,rel,res,sector);
  const pieces=[];
  for(let i=0;i<count;i++) {
    const piece=id(n*1000+i);pieces.push(piece);
    await db.query("INSERT INTO production_pieces(id,piece_uid,traceability_code,lot_id,production_order_id,pcp_import_batch_id,route_steps,completed_steps,status,requires_cut,requires_packaging,requires_separation) VALUES($1,$2,$2,$3,$4,$5,$6,'{}','planned',true,true,false)",[piece,`PIECE-${n}-${i}`,lot,order,batch,options.route ?? ['cut','packaging','shipping']]);
    await own(db,'production_pieces',piece,sector);
  }
  return {batch,lot,order,pieces,sector};
}
