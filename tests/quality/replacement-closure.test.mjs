import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const { PGlite } = await import(process.env.PGLITE_MODULE);
const root = new URL('../../', import.meta.url);
for (const mode of ['deployed-wrapper', 'historical-source']) {
const db = new PGlite();
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    create function auth.uid() returns uuid language sql as $$select '00000000-0000-0000-0000-000000000001'::uuid$$;
    create table production_pieces(id uuid primary key,status text,updated_at timestamptz);
    create table replacement_orders(id uuid primary key,status text,original_piece_id uuid,replacement_piece_id uuid,completed_at timestamptz,updated_at timestamptz);
    create table quality_nonconformities(id uuid primary key,status text,notes text,closed_at timestamptz,closed_by uuid,related_replacement_id uuid);
    create table quality_actions(id uuid primary key,nonconformity_id uuid,what text,who_owner_name text,when_deadline timestamptz,status text,result_notes text,efficacy_verified boolean,efficacy_verified_at timestamptz,efficacy_verified_by uuid);
    create function can_manage_quality() returns boolean language sql as $$select true$$;
    insert into production_pieces values ('10000000-0000-0000-0000-000000000001','pending',null),('10000000-0000-0000-0000-000000000002','pending',null);
    insert into replacement_orders values ('20000000-0000-0000-0000-000000000001','in_production','10000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000002',null,null);
    insert into quality_nonconformities values ('30000000-0000-0000-0000-000000000001','open','Observação original',null,null,'20000000-0000-0000-0000-000000000001');
  `);
  if (mode === 'deployed-wrapper') {
    await db.exec(`    create function complete_piece_replacement_impl(p_order_id uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $function$
    declare v_order record; v_user_id uuid:=auth.uid();
    begin
      SELECT * INTO v_order FROM public.replacement_orders WHERE id = p_order_id;
      IF v_order IS NULL THEN RAISE EXCEPTION 'Ordem de reposicao nao encontrada.'; END IF;
      IF v_order.status = 'completed' THEN RETURN jsonb_build_object('success',true,'already_completed',true); END IF;
      UPDATE public.replacement_orders SET status='completed',completed_at=now(),updated_at=now() WHERE id=p_order_id;
      IF v_order.original_piece_id IS NOT NULL THEN UPDATE public.production_pieces SET status='replaced',updated_at=now() WHERE id=v_order.original_piece_id; END IF;
      IF v_order.replacement_piece_id IS NOT NULL THEN UPDATE public.production_pieces SET status='completed',updated_at=now() WHERE id=v_order.replacement_piece_id; END IF;
      UPDATE public.quality_nonconformities SET status='closed',closed_at=now(),closed_by=v_user_id WHERE related_replacement_id=p_order_id AND status!='closed';
      RETURN jsonb_build_object('success',true,'status','completed');
    end; $function$;
    create function complete_piece_replacement(p_order_id uuid,p_payload jsonb) returns jsonb language plpgsql security definer set search_path=pg_catalog,public as $$begin
      if not (select public.can_manage_quality()) then raise exception 'QUALITY_PERMISSION_REQUIRED' using errcode='42501'; end if;
      return public.complete_piece_replacement_impl(p_order_id,p_payload);
    end;$$;
`);
  } else {
    // No implementation function or wrapper is invented on this clean database.
    // Replay the actual historical function definitions byte-for-byte from source.
    const replayFunction = async (migration, name) => {
      const source = await readFile(new URL(`supabase/migrations/${migration}`, root), 'utf8');
      const start = source.indexOf(`create or replace function public.${name}(`);
      assert.ok(start >= 0, name);
      const end = source.indexOf('$function$;', start) + '$function$;'.length;
      await db.exec(source.slice(start, end));
    };
    await db.exec(`
      alter table production_pieces add route_steps text[] default '{}', add completed_steps text[] default '{}',
        add requires_cut boolean default false, add requires_edge boolean default false,
        add requires_cnc boolean default false, add requires_joinery boolean default false,
        add manual_joinery boolean default false, add requires_separation boolean default false,
        add requires_packaging boolean default false, add replacement_status text,
        add production_status text, add current_stage text;
      alter table replacement_orders add notes text;
      alter table quality_nonconformities add updated_at timestamptz;
      create table production_stage_policies(stage_code text primary key,traceable_collection_required boolean);
    `);
    await replayFunction('20260728143000_flexible_routes_optional_finish_stages.sql', 'normalize_production_name');
    await replayFunction('20260728145000_optimize_route_stage_progress.sql', 'canonical_production_stage_name');
    await replayFunction('20260728145000_optimize_route_stage_progress.sql', 'canonicalize_production_route');
    await replayFunction('20260730025359_effective_replacement_accounting_and_printing.sql', 'complete_piece_replacement');
    const source = await readFile(new URL('supabase/migrations/20260730025359_effective_replacement_accounting_and_printing.sql', root), 'utf8');
    await db.exec(source.slice(source.indexOf('revoke all on function public.complete_piece_replacement'), source.indexOf('comment on function public.complete_piece_replacement')));
    assert.equal((await db.query("select to_regprocedure('public.complete_piece_replacement_impl(uuid,jsonb)') absent")).rows[0].absent, null);
  }
  const signature = mode === 'historical-source' ? 'public.complete_piece_replacement(uuid,jsonb)' : 'public.complete_piece_replacement_impl(uuid,jsonb)';
  const metadata = async () => (await db.query('select proowner,proacl,prosecdef,proconfig from pg_proc where oid=$1::regprocedure',[signature])).rows[0];
  const before = await metadata();
  await db.exec(await readFile(new URL('supabase/migrations/20261001150724_quality_action_closure_guards.sql',root),'utf8'));
  const complete = () => db.query("select complete_piece_replacement('20000000-0000-0000-0000-000000000001','{}') result");
  await assert.rejects(complete(), /justificativa/);
  assert.equal((await db.query('select status from replacement_orders')).rows[0].status,'in_production');
  assert.deepEqual((await db.query('select status from production_pieces')).rows.map(r=>r.status),['pending','pending']);
  await db.exec(await readFile(new URL('supabase/migrations/20261001162526_replacement_quality_closure_compatibility.sql',root),'utf8'));
  assert.deepEqual(await metadata(),before);
  assert.equal((await complete()).rows[0].result.success,true);
  const nc=(await db.query('select * from quality_nonconformities')).rows[0];
  assert.equal(nc.status,'closed'); assert.match(nc.notes,/Observação original/); assert.match(nc.notes,/Reposição .* concluída/);
  assert.equal(nc.closed_by,'00000000-0000-0000-0000-000000000001'); assert.ok(nc.closed_at);
  assert.deepEqual((await db.query('select status from production_pieces order by id')).rows.map(r=>r.status),['replaced','completed']);
  assert.equal((await complete()).rows[0].result.already_completed,true);
  assert.equal((await db.query('select notes from quality_nonconformities')).rows[0].notes,nc.notes);
  // Pending efficacy must keep the NC open without reverting completed replacement accounting.
  await db.exec("update replacement_orders set status='in_production'; update quality_nonconformities set status='open',notes='Observação'; insert into quality_actions(id,nonconformity_id,what,who_owner_name,when_deadline,status,efficacy_verified) values ('40000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001','Ação','Responsável',now(),'pending',false)");
  assert.equal((await complete()).rows[0].result.success,true);
  assert.equal((await db.query('select status from quality_nonconformities')).rows[0].status,'open');
  await assert.rejects(db.exec("update quality_nonconformities set status='closed',notes='   '"),/justificativa/);
  await assert.rejects(db.exec("update quality_nonconformities set status='closed',notes='Resultado'"),/eficácia/);
  if (mode === 'historical-source') {
    await db.exec("update replacement_orders set status='in_production'; update production_pieces set route_steps=array['cut'],completed_steps='{}' where id='10000000-0000-0000-0000-000000000002'");
    await assert.rejects(complete(), /etapas obrigatórias pendentes/);
  }
  console.log(JSON.stringify({mode,passed:true,full_transaction:true,rollback_reproduced:true,pending_actions_preserved:true,authorization_metadata_preserved:true}));
} finally { await db.close(); }
}
