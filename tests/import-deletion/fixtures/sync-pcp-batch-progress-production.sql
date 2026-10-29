CREATE OR REPLACE FUNCTION public.sync_pcp_batch_progress_from_piece()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF EXISTS(SELECT 1 FROM private.external_packaging_context c WHERE c.txid=txid_current() AND c.actor_id=auth.uid() AND c.batch_id=NEW.pcp_import_batch_id) THEN RETURN NEW; END IF;
  IF current_setting('acprod.collection_v3_decision', true) = 'on'
     AND (coalesce(auth.role(), '') = 'service_role' OR private.collection_immediate_context_active_v3()) THEN
    -- The decision writes its durable projection outbox in the same transaction.
    -- No shared import-batch row is updated while the piece locks are held.
    RETURN NEW;
  END IF;
  -- Preserve production's existing import guard: the import RPC performs
  -- one authoritative batch refresh after attaching its new pieces.
  IF OLD.pcp_import_batch_id IS NULL AND NEW.pcp_import_batch_id IS NOT NULL THEN
    RETURN NEW;
  END IF;
  IF OLD.pcp_import_batch_id IS DISTINCT FROM NEW.pcp_import_batch_id
     AND OLD.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(OLD.pcp_import_batch_id);
  END IF;
  IF NEW.pcp_import_batch_id IS NOT NULL THEN
    PERFORM public.refresh_pcp_batch_progress(NEW.pcp_import_batch_id);
  END IF;
  RETURN NEW;
END;
$function$


