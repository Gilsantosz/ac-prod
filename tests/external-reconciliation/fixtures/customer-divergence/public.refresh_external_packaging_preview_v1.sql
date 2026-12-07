CREATE OR REPLACE FUNCTION public.refresh_external_packaging_preview_v1(p_import_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare i private.external_packaging_imports;begin
 IF EXISTS(SELECT 1 FROM private.external_packaging_imports WHERE id=p_import_id AND source_kind='admin_confirmation') THEN
  RAISE EXCEPTION 'Use o fluxo administrativo de encerramento.' USING errcode='42501'; END IF;

 select * into i from private.external_packaging_imports where id=p_import_id;
 if not found then raise exception 'Prévia não localizada.';end if;
 perform private.external_packaging_authorize(i.batch_id,true);
 if i.created_by<>auth.uid() or i.state<>'preview' then raise exception 'Recalcule sua própria prévia antes de confirmar.' using errcode='42501';end if;
 perform private.external_packaging_validate_request_age_v1(i.id);
 return private.external_packaging_preview(i.batch_id,i.file_name,encode(i.file_bytes,'base64'),i.mapping);
end $function$
