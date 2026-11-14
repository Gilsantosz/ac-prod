-- Module view of a piece drawing: the client filtered pcp_import_rows by
-- raw_cells->>28/31 through PostgREST. Under RLS a non-leakproof JSON filter
-- cannot be an index condition, so every row of the batch paid the workspace
-- policy (≈0.4–0.8 s). This RPC uses the module index first and then applies
-- the very same authorization to the few rows found.
create or replace function public.get_pcp_module_rows_v1(p_batch_id uuid, p_order text, p_item text)
returns table(batch_id uuid, barcode_normalized text, row_number integer, raw_cells jsonb)
language plpgsql stable security definer set search_path to 'pg_catalog' as $$
declare selected uuid;
begin
 if auth.uid() is null or not coalesce(public.has_permission('view_pcp') or public.has_permission('manage_pcp')
   or public.get_my_role() in ('admin','manager'),false) then
  raise exception 'Sem permissão para consultar o PCP.' using errcode='42501';
 end if;
 if p_batch_id is null or nullif(btrim(p_order),'') is null or nullif(btrim(p_item),'') is null
   or length(p_order)>80 or length(p_item)>80 then
  raise exception 'Módulo inválido.' using errcode='22023';
 end if;
 selected:=private.ws_requested_sector();
 return query
 select r.batch_id, r.barcode_normalized::text, r.row_number::integer, r.raw_cells
 from public.pcp_import_rows r
 where r.batch_id=p_batch_id and (r.raw_cells->>28)=p_order and (r.raw_cells->>31)=p_item
   and private.ws_matches_in_sector(selected,'pcp_import_rows',to_jsonb(r)) is true
 order by r.row_number
 limit 301;
end $$;
revoke all on function public.get_pcp_module_rows_v1(uuid,text,text) from public, anon;
grant execute on function public.get_pcp_module_rows_v1(uuid,text,text) to authenticated;
