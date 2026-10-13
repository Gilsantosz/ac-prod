DO $patch$ DECLARE f regprocedure:='private.notify_collection_inbox_worker()'::regprocedure;body text:=pg_get_functiondef(f);BEGIN IF md5(body)='6f2dfa62c648342ea3349980c900f772' THEN RETURN;END IF;IF md5(body)<>'a0afdddb164fc3b831d3cb42e0374bfd' THEN RAISE EXCEPTION 'LEGACY_NOTIFY_BASELINE_CHANGED';END IF;EXECUTE $definition$CREATE OR REPLACE FUNCTION private.notify_collection_inbox_worker()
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
      AND coalesce(row.pipeline_version,2)=2
  ) THEN
    PERFORM private.wake_collection_inbox_worker('insert-trigger', 60);
  END IF;
  RETURN NULL;
END;
$function$
$definition$;END;$patch$;
