CREATE OR REPLACE FUNCTION private.external_packaging_authorize(p_batch_id uuid, p_mutate boolean)
 RETURNS uuid
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare selected uuid:=private.ws_requested_sector(); b public.promob_import_batches; actor public.profiles;
begin
 select * into actor from public.profiles where id=private.file_job_actor_v1() and active is true;
 if actor.id is null or selected is null or not private.sector_can_read(selected) or not public.can_view_order_consultation() then
  raise exception 'Sem permissão de consulta ou setor inválido.' using errcode='42501'; end if;
 if p_mutate and not private.external_packaging_can_manage() then
  raise exception 'É necessária a autorização Conciliar faltantes por CSV.' using errcode='42501'; end if;
 select * into b from public.promob_import_batches where id=p_batch_id;
 if not found or not private.ws_matches_in_sector(selected,'promob_import_batches',to_jsonb(b)) then
  raise exception 'Lote não disponível neste setor.' using errcode='42501'; end if;
 -- A complement is meaningful only against the complete lot, never a cell-filtered subset.
 if not exists(select 1 from public.production_lots l where l.pcp_import_batch_id=p_batch_id)
 or exists(select 1 from public.production_lots l where l.pcp_import_batch_id=p_batch_id
   and (not private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l))
    or (actor.role not in('operator','supervisor','quality_manager','manager','admin') and l.id not in(select public.current_profile_readable_lot_ids())))) then
  raise exception 'A conciliação exige acesso a todos os pedidos e células deste lote.' using errcode='42501'; end if;
 return selected;
end $function$
