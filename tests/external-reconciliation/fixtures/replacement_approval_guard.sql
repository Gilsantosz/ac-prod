CREATE OR REPLACE FUNCTION public.enforce_replacement_approval_permission()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  IF auth.role() = 'service_role' OR public.can_manage_replacement_actions() THEN
    RETURN NEW;
  END IF;

  IF auth.uid() IS NOT NULL
     AND current_user = (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb)'::regprocedure)
     AND (OLD.status IN ('released', 'in_production') OR (OLD.status = 'completed' AND NEW.status = 'completed'))
     AND NEW.status IN ('in_production', 'completed')
     AND (to_jsonb(OLD) - ARRAY['status', 'updated_at', 'completed_at']) = (to_jsonb(NEW) - ARRAY['status', 'updated_at', 'completed_at'])
     AND EXISTS (
       SELECT 1 FROM sector_workspace.production_pieces piece
       JOIN sector_workspace.production_stage_readings reading ON reading.piece_id = piece.id
       WHERE piece.id = NEW.replacement_piece_id
         AND piece.original_piece_id = NEW.original_piece_id
         AND piece.is_replacement IS TRUE
         AND ((NEW.status = 'in_production' AND piece.status IN ('in_progress', 'in_production')) OR (NEW.status = 'completed' AND piece.status = 'completed'))
         AND reading.user_id = auth.uid()
         AND reading.status = 'approved'
         AND reading.event_type = 'replacement_approval'
         AND reading.step_name = ANY(piece.completed_steps)
         AND reading.created_at >= transaction_timestamp()
     ) THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'REPLACEMENT_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE = '42501';
END;
$function$;

