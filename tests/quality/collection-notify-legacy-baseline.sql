CREATE OR REPLACE FUNCTION private.notify_collection_inbox_worker()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM new_collection_rows row
    WHERE row.status_sincronizacao = 'recebida'
  ) THEN
    PERFORM private.wake_collection_inbox_worker('insert-trigger', 60);
  END IF;
  RETURN NULL;
END;
$function$
