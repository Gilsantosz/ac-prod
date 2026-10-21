CREATE OR REPLACE FUNCTION private.external_packaging_summary(p_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select i.summary||jsonb_build_object('id',i.id,'file_name',i.file_name,'file_hash',i.file_hash,'state',i.state,'created_at',i.created_at,
  'created_by',i.created_by,'confirmed_at',i.confirmed_at,'completed_at',i.completed_at,'is_active',i.is_active,
  'processed',(select count(*) from private.external_packaging_decisions d where d.import_id=i.id and d.processed and d.action<>'external'))
 from private.external_packaging_imports i where i.id=p_id
$function$
