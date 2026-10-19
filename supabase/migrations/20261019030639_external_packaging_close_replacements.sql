begin;
-- All changes retain the existing RPC ACLs and transaction authorization.
do $guard$ begin
 if md5(pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure)) is distinct from 'c200943a4387186f0896a788f2430360'
 or md5(pg_get_functiondef('private.external_packaging_apply(uuid)'::regprocedure)) is distinct from '67227f4fa2b415eae0787b4401c09d83'
 or md5(pg_get_functiondef('public.enforce_replacement_approval_permission()'::regprocedure)) is distinct from '873bb034fa8c951e541b01e924e977d2'
 then raise exception 'CSV_REPLACEMENT_SOURCE_DRIFT';end if;
 if to_regprocedure('private.external_packaging_replacement_snapshot(uuid,uuid)') is not null then raise exception 'CSV_REPLACEMENT_HELPER_EXISTS';end if;
end $guard$;

create function private.external_packaging_replacement_snapshot(p_root uuid,p_leaf uuid) returns jsonb
language plpgsql stable set search_path=pg_catalog as $snapshot$
declare ids uuid[]:=array[p_leaf]; cursor_id uuid:=p_leaf; parent_id uuid; orders jsonb;
begin
 -- Follow actual replacement links backwards; do not infer links from a barcode.
 while cursor_id is distinct from p_root loop
  if cardinality(ids)>16 then raise exception 'Cadeia de reposição excede o limite de conciliação.';end if;
  select r.original_piece_id into parent_id from public.replacement_orders r
   where r.replacement_piece_id=cursor_id and r.status not in('cancelled','Cancelada')
   order by coalesce(r.updated_at,r.created_at) desc,r.id desc limit 1;
  if parent_id is null or parent_id=any(ids) then raise exception 'O vínculo da reposição mudou; recalcule a prévia.' using errcode='40001';end if;
  ids:=array_append(ids,parent_id);cursor_id:=parent_id;
 end loop;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'status',r.status,
  'original_piece_id',r.original_piece_id,'replacement_piece_id',r.replacement_piece_id) order by r.id),'[]'::jsonb)
 into orders from public.replacement_orders r
 where r.original_piece_id=any(ids) and (r.replacement_piece_id is null or r.replacement_piece_id=any(ids))
  and r.status not in('completed','cancelled','Finalizada','Cancelada');
 return jsonb_build_object('piece_ids',ids,'orders',orders);
end $snapshot$;
revoke all on function private.external_packaging_replacement_snapshot(uuid,uuid) from public,anon,authenticated,service_role;

do $planner$
declare definition text;
begin
 definition:=pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure);
 definition:=replace(definition,'(select count(*) from pg_temp.external_packaging_csv)<2','(select count(*) from pg_temp.external_packaging_csv)<1');
 definition:=replace(definition,
 $old$   when d.action='complete' and (p.replacement_pending or p.before_state->>'replacement_status' in('requested','in_production')) then 'Reposição em aberto impede baixa automática da peça ausente do arquivo.'
$old$,'');
 definition:=replace(definition,
 $old$source_unit,match_method,match_context,case when action<>'invalid'$old$,
 $new$source_unit,match_method,match_context || case when action='complete' then jsonb_build_object('replacement_completion',private.external_packaging_replacement_snapshot(root_piece_id,piece_id)) else '{}'::jsonb end match_context,case when action<>'invalid'$new$);
 definition:=replace(definition,
 $old$'matching_rule_version','official_lot_order_v1',$old$,
 $new$'replacement_completion_count',coalesce(sum(jsonb_array_length(e->'match_context'->'replacement_completion'->'orders')) filter(where e->>'action'='complete'),0),
  'matching_rule_version','official_lot_order_v1',$new$);
 execute definition;
end $planner$;

-- The exception is bound to an authorized, confirmed CSV decision and its
-- evidence in this transaction. It does not grant ordinary approval rights.
do $permission$
declare definition text;
begin
 definition:=pg_get_functiondef('public.enforce_replacement_approval_permission()'::regprocedure);
 definition:=replace(definition,
 $old$  RAISE EXCEPTION 'REPLACEMENT_APPROVAL_PERMISSION_REQUIRED'$old$,
 $new$  IF auth.uid() IS NOT NULL
    AND current_user=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='private.external_packaging_apply(uuid)'::regprocedure)
    AND NEW.status='completed' AND OLD.status NOT IN('completed','cancelled','Finalizada','Cancelada')
    AND (to_jsonb(OLD)-ARRAY['status','updated_at','completed_at','notes'])=(to_jsonb(NEW)-ARRAY['status','updated_at','completed_at','notes'])
    AND EXISTS(
     SELECT 1 FROM private.external_packaging_context c
     JOIN private.external_packaging_imports i ON i.batch_id=c.batch_id AND i.state='applying'
     JOIN private.external_packaging_decisions d ON d.import_id=i.id AND d.action='complete' AND NOT d.processed
     WHERE c.txid=txid_current() AND c.actor_id=auth.uid()
      AND d.match_context->'replacement_completion'->'orders' @> jsonb_build_array(jsonb_build_object(
       'id',OLD.id,'status',OLD.status,'original_piece_id',OLD.original_piece_id,'replacement_piece_id',OLD.replacement_piece_id))
      AND NOT EXISTS(SELECT 1 FROM unnest(d.route_prefix) stage
       WHERE NOT EXISTS(SELECT 1 FROM private.external_packaging_evidence e
        WHERE e.import_id=i.id AND e.piece_id=d.piece_id AND e.step_code=public.normalize_route_step_code(stage)))
    ) THEN RETURN NEW;END IF;

  RAISE EXCEPTION 'REPLACEMENT_APPROVAL_PERMISSION_REQUIRED'$new$);
 execute definition;
end $permission$;

do $apply$
declare definition text;
begin
 definition:=pg_get_functiondef('private.external_packaging_apply(uuid)'::regprocedure);
 definition:=replace(definition,'step text; remaining integer;','step text; remaining integer; processed_count integer; replacement_snapshot jsonb; replacement_row public.replacement_orders;');
 definition:=replace(definition,
 $old$  select * into p from public.production_pieces where id=d.piece_id for update;$old$,
 $new$  replacement_snapshot:=d.match_context->'replacement_completion';
  if d.action='complete' and replacement_snapshot is not null then
   -- Match the existing collector's order-before-piece locking discipline.
   perform 1 from public.replacement_orders r
    where r.id in(select (value->>'id')::uuid from jsonb_array_elements(replacement_snapshot->'orders'))
    order by r.id for update;
   if private.external_packaging_replacement_snapshot(d.root_piece_id,d.piece_id) is distinct from replacement_snapshot then
    raise exception 'A reposição mudou após a prévia; recalcule o arquivo antes de aplicar.' using errcode='40001';
   end if;
   perform 1 from public.production_pieces piece
    where piece.id in(select value::uuid from jsonb_array_elements_text(replacement_snapshot->'piece_ids'))
    order by piece.id for update;
  end if;
  select * into p from public.production_pieces where id=d.piece_id for update;$new$);
 definition:=replace(definition,
 $old$   if p.status in('replacement_requested','replacement_in_production') then raise exception 'Reposição em aberto impede baixa externa.';end if;$old$,
 $new$   if p.status in('replacement_requested','replacement_in_production') and replacement_snapshot is null then
    raise exception 'Reposição em aberto: recalcule a prévia para concluir pelo novo relatório oficial.';end if;$new$);
 definition:=replace(definition,
 $old$or p.status in('packed','inspected','ready_for_shipping','shipped') then
    update private.external_packaging_decisions$old$,
 $new$or p.status in('packed','inspected','ready_for_shipping','shipped') then
    if coalesce(jsonb_array_length(replacement_snapshot->'orders'),0)=0 then
    update private.external_packaging_decisions$new$);
 definition:=replace(definition,
 $old$    continue;
   end if;
   foreach step$old$,
 $new$    continue;
    end if;
   end if;
   foreach step$new$);
 definition:=replace(definition,
 $old$   -- Force the audited route trigger to recompute its two legitimate sources.$old$,
 $new$   if replacement_snapshot is not null then
    for replacement_row in select r.* from public.replacement_orders r
     where r.id in(select (value->>'id')::uuid from jsonb_array_elements(replacement_snapshot->'orders'))
     order by r.id loop
     if not private.ws_matches_in_sector(i.sector_id,'replacement_orders',to_jsonb(replacement_row)) then
      raise exception 'Reposição fora do setor da conciliação.' using errcode='42501';end if;
     update public.replacement_orders set status='completed',completed_at=now(),updated_at=now(),
      notes=concat_ws(E'\n',nullif(notes,''),'Concluída pelo relatório oficial '||i.file_name||' | conciliação '||i.id::text)
      where id=replacement_row.id;
     insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
     values(auth.uid(),'replacement.external_completed','replacement_orders',replacement_row.id::text,
      jsonb_build_object('import_id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,
       'root_piece_id',d.root_piece_id,'piece_id',d.piece_id,'status_before',replacement_row.status,
       'status_after','completed','origin','official_missing_packaging_list','collector_reading_created',false),true);
    end loop;
   end if;
   -- Force the audited route trigger to recompute its two legitimate sources.$new$);
 definition:=replace(definition,
 $old$    packaging_status='packed',updated_at=now() where id=p.id;$old$,
 $new$    packaging_status='packed',
    status=case when replacement_snapshot is not null then 'completed' else status end,
    replacement_status=case when replacement_snapshot is null then replacement_status when coalesce(is_replacement,false) then 'replaced' else 'none' end,
    updated_at=now() where id=p.id;$new$);
 definition:=replace(definition,
 $old$ perform public.refresh_pcp_batch_progress(i.batch_id);
 select count(*) into remaining from private.external_packaging_decisions where import_id=i.id and not processed;$old$,
 $new$ select count(*) filter(where not processed),count(*) filter(where processed and action<>'external')
 into remaining,processed_count from private.external_packaging_decisions where import_id=i.id;
 -- Keep 25-row transactions. Avoid an entire-lot recalculation for each one:
 -- publish bounded checkpoints and always publish the final canonical totals.
 if remaining=0 or processed_count-coalesce((i.summary->>'progress_checkpoint')::integer,0)>=250 then
  perform public.refresh_pcp_batch_progress(i.batch_id);
  update private.external_packaging_imports set summary=summary||jsonb_build_object('progress_checkpoint',processed_count) where id=i.id;
 end if;$new$);
 execute definition;
end $apply$;
notify pgrst,'reload schema';
commit;

