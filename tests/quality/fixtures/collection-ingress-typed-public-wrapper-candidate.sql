CREATE OR REPLACE FUNCTION public.ingest_collection_batch_v3(p_batch_id uuid, p_device_id uuid, p_events jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'extensions', 'pgmq', 'realtime', 'pg_temp'
AS $function$
DECLARE bundle private.collection_ingress_bundle_v4;
BEGIN
 bundle:=private.ingest_collection_batch_core_v4(p_batch_id,p_device_id,p_events);
 RETURN bundle.response;
END;
$function$
