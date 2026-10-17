begin;
-- PCP permission must authorize every step, including original-file retention.
-- Existing administrator policies and workspace write/read guards stay in place.
create policy productive_backups_pcp_insert on storage.objects for insert to authenticated
with check (bucket_id='productive-backups' and public.has_permission('manage_pcp')
  and owner_id=(select auth.uid())::text);
create policy productive_backups_pcp_read_own on storage.objects for select to authenticated
using (bucket_id='productive-backups' and public.has_permission('manage_pcp')
  and owner_id=(select auth.uid())::text);
create policy productive_backups_pcp_cleanup on storage.objects for delete to authenticated
using (bucket_id='productive-backups' and public.has_permission('manage_pcp')
  and owner_id=(select auth.uid())::text and not exists (
    select 1 from public.promob_import_batches b where b.raw_xml_storage_path=objects.name));
create policy promob_batches_pcp_insert on public.promob_import_batches for insert to authenticated
with check (public.has_permission('manage_pcp') and imported_by=(select auth.uid()));
create policy promob_batches_pcp_update_own on public.promob_import_batches for update to authenticated
using (public.has_permission('manage_pcp') and imported_by=(select auth.uid()))
with check (public.has_permission('manage_pcp') and imported_by=(select auth.uid()));
-- Preserve the deployed function body and sector_workspace filtering exactly.
do $migration$
declare definition text; old_guard text := $$v_current_user IS NULL OR public.get_my_role() NOT IN ('admin','manager','supervisor')$$;
begin
 select pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure) into definition;
 if strpos(definition,old_guard)=0 then raise exception 'Unexpected PCP authorization guard; migration aborted'; end if;
 execute replace(definition,old_guard,
 $$v_current_user IS NULL OR NOT (coalesce(public.get_my_role() IN ('admin','manager','supervisor'),false) OR public.has_permission('manage_pcp'))$$);
end $migration$;
alter policy pcp_images_insert on public.pcp_piece_images with check (
  (public.get_my_role() in ('admin','manager') or public.has_permission('manage_pcp'))
  and uploaded_by=(select auth.uid())
  and exists (select 1 from public.promob_import_batches b where b.id=batch_id)
  and exists (select 1 from storage.objects o where o.bucket_id='pcp-piece-images' and o.name=storage_path and o.owner_id=(select auth.uid())::text)
  and exists (select 1 from public.pcp_import_rows r where r.batch_id=pcp_piece_images.batch_id
    and upper(btrim(regexp_replace(replace(coalesce(r.raw_cells->>23,r.normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/',''))) = file_key)
);
alter policy pcp_piece_images_storage_insert on storage.objects with check (
  bucket_id='pcp-piece-images' and (public.get_my_role() in ('admin','manager') or public.has_permission('manage_pcp'))
  and owner_id=(select auth.uid())::text
  and exists (select 1 from public.promob_import_batches b where b.id::text=split_part(name,'/',1)));
alter policy pcp_piece_images_storage_cleanup on storage.objects using (
  bucket_id='pcp-piece-images' and owner_id=(select auth.uid())::text
  and (public.get_my_role() in ('admin','manager') or public.has_permission('manage_pcp'))
  and exists (select 1 from public.promob_import_batches b where b.id::text=split_part(name,'/',1))
  and not exists (select 1 from public.pcp_piece_images i where i.storage_path=name));
commit;
