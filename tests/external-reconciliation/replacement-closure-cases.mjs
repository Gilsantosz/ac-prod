export async function verifyReplacementClosures({ db, id, read, fixture, owner, actor, seedFamily, own, preview, rpc, finish, same, denied, ownerScalar, noBusinessFacts }) {
  await actor();
  const families = [];
  for (const [index, status] of ['requested', 'under_review', 'approved', 'released', 'in_production'].entries()) {
    await owner();
    const family = await seedFamily(id(300 + index), id(1), 300 + index, 2, 90000 + index * 10);
    await actor();
    const first = await preview(family.batch, family.pieces.map(p => p.barcode), 'primeiro.csv', { lot: family.lotCode, order: family.orderCode });
    await rpc('confirm_external_packaging_v1', [first.id, family.lotCode]); await finish(first.id);
    await owner();
    const original = family.pieces[1].id;
    const order = (await db.query('SELECT id FROM public.replacement_orders WHERE original_piece_id=$1', [original])).rows[0].id;
    let leaf = original;
    if (['approved', 'released', 'in_production'].includes(status)) {
      leaf = id(95000 + index);
      await db.query(`INSERT INTO public.production_pieces(id,piece_uid,traceability_code,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,status,current_stage,is_active,is_replacement,original_piece_id,replacement_status)
       SELECT $2::uuid,'SUB-'||$2::text,'SUB-'||$2::text,piece_code,piece_name,lot_id,production_order_id,pcp_import_batch_id,lot_code,order_number,route_steps,'planned','cut',true,true,id,'in_production' FROM public.production_pieces WHERE id=$1`, [original, leaf]);
      await own('production_pieces', leaf, id(1));
      await db.query("UPDATE public.production_pieces SET status='replaced',replacement_status='replaced' WHERE id=$1", [original]);
    }
    await db.query('UPDATE public.replacement_orders SET status=$2,replacement_piece_id=$3 WHERE id=$1', [order, status, leaf === original ? null : leaf]);
    families.push({ family, order, original, leaf, status });
  }
  // A confirmed older run must remain resumable after deployment.
  await owner(); const legacy = await seedFamily(id(320), id(1), 320, 40, 96000);
  await actor(); const oldRun = await preview(legacy.batch, [legacy.pieces[0].barcode], 'em-andamento.csv', { lot: legacy.lotCode, order: legacy.orderCode });
  await rpc('confirm_external_packaging_v1', [oldRun.id, legacy.lotCode]);
  await owner();
  await db.exec(`CREATE FUNCTION public.can_manage_replacement_actions() RETURNS boolean LANGUAGE sql STABLE AS $$SELECT current_setting('test.manage_replacements',true)='on'$$;
   CREATE FUNCTION public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb) RETURNS jsonb LANGUAGE sql AS $$SELECT '{}'::jsonb$$;`);
  await db.exec(await fixture('replacement_approval_guard'));
  await db.exec('CREATE TRIGGER enforce_replacement_permission BEFORE UPDATE OF status ON public.replacement_orders FOR EACH ROW EXECUTE FUNCTION public.enforce_replacement_approval_permission()');
  const metadata = () => ownerScalar("SELECT jsonb_agg(jsonb_build_object('id',oid::regprocedure::text,'acl',proacl::text,'owner',proowner,'config',proconfig,'definer',prosecdef) ORDER BY oid::regprocedure::text) value FROM pg_proc WHERE oid IN('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure,'private.external_packaging_apply(uuid)'::regprocedure,'public.enforce_replacement_approval_permission()'::regprocedure)");
  const beforeMetadata = await metadata();
  const migration = await read('supabase/migrations/20261019030639_external_packaging_close_replacements.sql');
  await db.exec(migration);
  same(await metadata(), beforeMetadata, 'CSV closure preserves function ACL, owner and execution settings');
  await actor();
  await denied(db.query("UPDATE public.replacement_orders SET status='completed' WHERE id=$1", [families[0].order]));
  await denied(db.query('SELECT private.external_packaging_replacement_snapshot($1,$1)', [families[0].original]));
  const beforeFacts = await noBusinessFacts();
  for (const { family, order, original, leaf, status } of families) {
    await actor();
    const next = await preview(family.batch, [family.pieces[0].barcode], 'segundo.csv', { lot: family.lotCode, order: family.orderCode });
    same(next.can_apply, true, `${status}: a piece absent from the replacement CSV can complete`);
    same(Number(next.replacement_completion_count), 1, `${status}: preview exposes the replacement that will close`);
    same(await ownerScalar('SELECT status value FROM public.replacement_orders WHERE id=$1', [order]), status, `${status}: preview does not close the request`);
    await actor(); await rpc('confirm_external_packaging_v1', [next.id, family.lotCode]);
    same(await ownerScalar('SELECT status value FROM public.replacement_orders WHERE id=$1', [order]), status, `${status}: confirmation alone has no business effect`);
    await finish(next.id);
    same(await ownerScalar('SELECT status value FROM public.replacement_orders WHERE id=$1', [order]), 'completed', `${status}: replacement is removed from active production queues`);
    same(await ownerScalar('SELECT packaging_status value FROM public.production_pieces WHERE id=$1', [leaf]), 'packed', `${status}: current physical piece completed through packaging`);
    same(await ownerScalar("SELECT 'shipping'=ANY(completed_steps) value FROM public.production_pieces WHERE id=$1", [leaf]), false, `${status}: no shipping completion is invented`);
    same(await ownerScalar('SELECT replacement_pending value FROM public.production_piece_accounting_for_scope($1,null) WHERE root_piece_id=$2', [family.batch, original]), false, `${status}: canonical tracking no longer counts an open replacement`);
    same(await ownerScalar("SELECT count(*)::int value FROM public.replacement_orders WHERE original_piece_id=$1 AND status='requested'", [family.pieces[0].id]), 1, `${status}: item still in the CSV remains in replacement`);
    same(await ownerScalar("SELECT count(*)::int value FROM public.system_audit_logs WHERE action='replacement.external_completed' AND entity_id=$1 AND metadata->>'import_id'=$2", [order, next.id]), 1, `${status}: closure records its official source file`);
    await actor(); await rpc('apply_external_packaging_chunk_v1', [next.id]);
    same(await ownerScalar("SELECT count(*)::int value FROM public.system_audit_logs WHERE action='replacement.external_completed' AND entity_id=$1", [order]), 1, `${status}: repeating a committed run is idempotent`);
  }
  same(await noBusinessFacts(), beforeFacts, 'CSV closure creates no collector readings or operator production entries');
  await actor(); await rpc('apply_external_packaging_chunk_v1', [oldRun.id]);
  same(await ownerScalar('SELECT count(*)::int value FROM private.test_refresh_calls WHERE batch_id=$1', [legacy.batch]), 0, 'small intermediate chunk avoids full-lot refresh');
  await finish(oldRun.id);
  same(await ownerScalar('SELECT count(*)::int value FROM private.test_refresh_calls WHERE batch_id=$1', [legacy.batch]), 1, 'legacy in-progress run retains one exact final refresh');
  await owner(); await db.query("SELECT set_config('test.manage_replacements','on',false)");
  const changed = families[0]; await db.query("UPDATE public.replacement_orders SET status='under_review' WHERE original_piece_id=$1", [changed.family.pieces[0].id]);
  await db.query("SELECT set_config('test.manage_replacements','off',false)");
  await actor();
  const stale = await preview(changed.family.batch, [changed.family.pieces[1].barcode], 'invalido.csv', { lot: changed.family.lotCode, order: changed.family.orderCode });
  same(stale.can_apply, false, 'a previously completed piece declared missing still requires review');
  await actor();
  const zero = await preview(changed.family.batch, [], 'sem-faltantes.csv', { lot: changed.family.lotCode, order: changed.family.orderCode });
  same(zero.can_apply, true, 'an official header-only file can declare no missing pieces');
  same(Number(zero.replacement_completion_count), 1, 'zero missing list closes the last outstanding replacement');
  await rpc('confirm_external_packaging_v1', [zero.id, changed.family.lotCode]);
  await owner(); await db.query("SELECT set_config('test.manage_replacements','on',false)");
  await db.query("UPDATE public.replacement_orders SET status='requested' WHERE original_piece_id=$1", [changed.family.pieces[0].id]);
  await db.query("SELECT set_config('test.manage_replacements','off',false)");
  await actor();
  await denied(rpc('apply_external_packaging_chunk_v1', [zero.id]), /reposição mudou/i);
  same(await ownerScalar('SELECT status value FROM public.replacement_orders WHERE original_piece_id=$1', [changed.family.pieces[0].id]), 'requested', 'stale decision does not clear a changed replacement');
  await actor(); await rpc('stop_external_packaging_v1', [zero.id]);
  const current = await preview(changed.family.batch, [], 'sem-faltantes-atual.csv', { lot: changed.family.lotCode, order: changed.family.orderCode });
  await rpc('confirm_external_packaging_v1', [current.id, changed.family.lotCode]); await finish(current.id);
  same(await ownerScalar("SELECT count(*)::int value FROM public.replacement_orders WHERE lot_id=$1 AND status NOT IN('completed','cancelled')", [changed.family.lot]), 0, 'last missing item disappears from active replacement queue');
  await owner(); await db.exec('DROP TRIGGER enforce_replacement_permission ON public.replacement_orders');
}
