CREATE OR REPLACE FUNCTION private.collection_immediate_context_active_v3()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'private', 'pg_temp'
AS $function$
 SELECT auth.uid() IS NOT NULL AND EXISTS(
  SELECT 1 FROM private.collection_immediate_context_v3 c
  WHERE c.backend_pid=pg_backend_pid() AND c.transaction_id=pg_current_xact_id()
   AND c.auth_user_id=auth.uid()
 );
$function$
