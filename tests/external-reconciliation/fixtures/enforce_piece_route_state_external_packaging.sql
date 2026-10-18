CREATE OR REPLACE FUNCTION public.enforce_piece_route_state()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_completed text[] := '{}'::text[]; v_next_step text;
  v_route_size integer := cardinality(COALESCE(NEW.route_steps,'{}'::text[])); v_special_status boolean;
BEGIN
  IF v_route_size=0 THEN RETURN NEW; END IF;
  IF TG_OP='UPDATE' AND NEW.completed_steps IS NOT DISTINCT FROM OLD.completed_steps
     AND COALESCE(NEW.current_stage,'') NOT IN ('Concluída','completed')
     AND COALESCE(NEW.status,'') <> 'completed' THEN RETURN NEW; END IF;
  SELECT COALESCE(array_agg(route_step ORDER BY ord),'{}'::text[]) INTO v_completed
  FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE EXISTS (SELECT 1 FROM sector_workspace.production_stage_readings reading
    WHERE reading.piece_id=NEW.id AND reading.status='approved'
      AND public.normalize_route_step_code(reading.step_name)=route_step) OR EXISTS (SELECT 1 FROM private.external_packaging_evidence e WHERE e.piece_id=NEW.id AND e.step_code=public.normalize_route_step_code(route_step));
  IF COALESCE(NEW.is_replacement,false)=false AND NEW.status='replaced' AND NEW.replacement_status='replaced' THEN v_completed:=NEW.route_steps; END IF;
  NEW.completed_steps:=v_completed;
  SELECT route_step INTO v_next_step FROM unnest(NEW.route_steps) WITH ORDINALITY route(route_step,ord)
  WHERE NOT (route_step=ANY(v_completed)) ORDER BY ord LIMIT 1;
  v_special_status:=COALESCE(NEW.status,'') IN ('rejected','blocked','replaced','replacement_requested','replacement_in_production','rework_pending','rework_in_progress','cancelled');
  IF v_next_step IS NULL THEN NEW.current_stage:='Concluída'; IF NOT v_special_status THEN NEW.status:='completed'; END IF;
  ELSE NEW.current_stage:=v_next_step; IF NOT v_special_status AND NEW.status<>'planned' THEN NEW.status:='in_progress'; END IF; END IF;
  RETURN NEW;
END; $function$

