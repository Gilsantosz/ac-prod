begin;
-- Read only the batches visible through the caller's existing sector/RLS scope.
-- One bounded aggregate serves a history page; no image bytes or CSV payloads leave the database.
create or replace function public.get_pcp_history_image_status(p_batch_ids uuid[])
returns table(batch_id uuid,referenced_images bigint,matched_images bigint,saved_images bigint,
 missing_images bigint,referenced_pieces bigint,pieces_with_images bigint,total_bytes bigint,last_uploaded_at timestamptz)
language plpgsql stable security invoker set search_path=''
as $fn$
begin
 if auth.uid() is null or not coalesce(public.has_permission('view_pcp') or public.has_permission('manage_pcp')
   or public.get_my_role() in ('admin','manager'),false) then
   raise exception 'Sem permissão para consultar o histórico do PCP.' using errcode='42501';
 end if;
 if p_batch_ids is null or cardinality(p_batch_ids)>100 or array_position(p_batch_ids,null) is not null then
   raise exception 'Selecione até 100 importações válidas.' using errcode='22023';
 end if;
 return query
 with visible_batches as materialized (
   select b.id from sector_workspace.promob_import_batches b where b.id=any(p_batch_ids)
 ), references_by_row as (
   select r.batch_id,upper(btrim(regexp_replace(replace(trim(both '"' from btrim(coalesce(
     nullif(r.normalized_payload->>'imageFileName',''),r.raw_cells->>23,r.normalized_payload->'raw_cells'->>23,''))),chr(92),'/'),'^.*/',''))) file_key
   from sector_workspace.pcp_import_rows r join visible_batches b on b.id=r.batch_id
 ), refs as materialized (
   select r.batch_id,r.file_key,count(*) pieces from references_by_row r where r.file_key<>'' group by r.batch_id,r.file_key
 ), images as materialized (
   select i.batch_id,i.file_key,i.byte_size,i.created_at from public.pcp_piece_images i join visible_batches b on b.id=i.batch_id
 ), reference_totals as (
   select r.batch_id,count(*) expected,sum(r.pieces)::bigint pieces from refs r group by r.batch_id
 ), image_totals as (
   select i.batch_id,count(*) saved,sum(i.byte_size)::bigint bytes,max(i.created_at) latest from images i group by i.batch_id
 ), matched_totals as (
   select r.batch_id,count(*) matched,sum(r.pieces)::bigint pieces from refs r join images i using(batch_id,file_key) group by r.batch_id
 )
 select b.id,coalesce(r.expected,0),coalesce(m.matched,0),coalesce(i.saved,0),
   coalesce(r.expected,0)-coalesce(m.matched,0),coalesce(r.pieces,0),coalesce(m.pieces,0),coalesce(i.bytes,0),i.latest
 from visible_batches b left join reference_totals r on r.batch_id=b.id
 left join image_totals i on i.batch_id=b.id left join matched_totals m on m.batch_id=b.id;
end $fn$;
revoke all on function public.get_pcp_history_image_status(uuid[]) from public,anon;
grant execute on function public.get_pcp_history_image_status(uuid[]) to authenticated;
comment on function public.get_pcp_history_image_status(uuid[]) is 'Read-only image coverage for at most 100 PCP imports, preserving caller RLS and selected sector.';
notify pgrst,'reload schema';
commit;
