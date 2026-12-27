CREATE OR REPLACE FUNCTION private.external_packaging_can_manage()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 select coalesce((select p.active is true and (p.role in('operator','supervisor','quality_manager','manager','admin')
  or p.permissions->'manage_external_packaging'='true'::jsonb) from public.profiles p where p.id=private.file_job_actor_v1()),false)
$function$
