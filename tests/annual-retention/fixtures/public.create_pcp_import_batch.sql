CREATE OR REPLACE FUNCTION public.create_pcp_import_batch(p_file jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
declare result public.promob_import_batches; selected uuid:=private.ws_requested_sector();
begin
 if auth.uid() is null or not coalesce(public.has_permission('manage_pcp') or public.get_my_role() in ('admin','manager'),false)
   or selected is null or not private.sector_can_read(selected) then
   raise exception 'Sem permissão para importar PCP neste setor.' using errcode='42501';
 end if;
 if nullif(btrim(p_file->>'file_name'),'') is null or nullif(btrim(p_file->>'general_lot_code'),'') is null
   or not exists(select 1 from storage.objects where bucket_id='productive-backups'
     and name=p_file->>'raw_xml_storage_path' and owner_id=auth.uid()::text) then
   raise exception 'Arquivo original não encontrado para esta conta.' using errcode='22023';
 end if;
 insert into public.promob_import_batches(file_name,general_lot_code,file_size,status,source_type,source_format,
   mapping_profile,mapping_version,total_lines,valid_lines,imported_by,imported_at,raw_xml_storage_path,retention_until,backup_status)
 values(p_file->>'file_name',p_file->>'general_lot_code',(p_file->>'file_size')::bigint,'pending','xml_upload',p_file->>'source_format',
   'pcp_promob_semicolon_v2',2,(p_file->>'total_lines')::integer,(p_file->>'valid_lines')::integer,auth.uid(),now(),
   p_file->>'raw_xml_storage_path',now()+interval '4 years','realizado') returning * into result;
 return to_jsonb(result);
end $function$
