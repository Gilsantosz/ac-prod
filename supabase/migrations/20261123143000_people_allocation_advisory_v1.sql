-- People planning supports production even with incomplete schedules.
-- No business rows, permission rules, confirmed hours or production facts are rewritten.
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';

CREATE INDEX hr_allocations_person_shift_plan_v1
  ON public.hr_allocations(employee_id, (split_part(btrim(shift),'º',1)), valid_from);
CREATE INDEX hr_allocations_sector_plan_v1
  ON public.hr_allocations(sector_id, valid_from, employee_id);
CREATE INDEX hr_employee_sectors_sector_person_v1
  ON public.hr_employee_sectors(sector_id, employee_id);
CREATE INDEX hr_capacity_models_sector_plan_v1
  ON public.hr_capacity_models(sector_id, valid_from);

DO $migration$
DECLARE definition text; needle text; replacement text;
BEGIN
  SELECT pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure) INTO definition;
  needle := $old$ IF p_entity='allocation' THEN
  IF EXISTS(WITH windows AS (
    SELECT r.valid_from,r.valid_until,r.allocation_fraction FROM public.hr_allocations r WHERE r.employee_id=employee AND r.id<>id AND r.shift=body->>'shift'
    UNION ALL SELECT (body->>'valid_from')::date,nullif(body->>'valid_until','')::date,(body->>'allocation_fraction')::numeric
   ), edges AS (SELECT valid_from d FROM windows UNION SELECT valid_until+1 FROM windows WHERE valid_until IS NOT NULL)
   SELECT 1 FROM edges e WHERE e.d>=(body->>'valid_from')::date AND e.d<=coalesce(nullif(body->>'valid_until','')::date,'infinity'::date)
    AND (SELECT sum(allocation_fraction) FROM windows w WHERE w.valid_from<=e.d AND coalesce(w.valid_until,'infinity'::date)>=e.d)>1) THEN RAISE EXCEPTION 'HR_PERSON_OVERALLOCATED'; END IF;
 END IF;
$old$;
  replacement := $new$ IF p_entity='allocation' THEN
  -- Allocation is an advisory plan, independent of confirmed working hours.
  -- Sweep only overlapping intervals; equal-day edges are combined before summing.
  IF EXISTS(WITH windows AS (
    SELECT greatest(r.valid_from,(body->>'valid_from')::date) AS starts_on,
      least(coalesce(r.valid_until,'infinity'::date),coalesce((body->>'valid_until')::date,'infinity'::date)) AS ends_on,
      r.allocation_fraction AS fraction
    FROM public.hr_allocations r
    WHERE r.employee_id=employee AND r.id<>id
      AND split_part(btrim(r.shift),'º',1)=split_part(btrim(body->>'shift'),'º',1)
      AND r.valid_from<=coalesce((body->>'valid_until')::date,'infinity'::date)
      AND coalesce(r.valid_until,'infinity'::date)>=(body->>'valid_from')::date
    UNION ALL SELECT (body->>'valid_from')::date,coalesce((body->>'valid_until')::date,'infinity'::date),(body->>'allocation_fraction')::numeric
   ), events AS (
    SELECT starts_on AS d,fraction AS delta FROM windows
    UNION ALL SELECT ends_on+1,-fraction FROM windows WHERE isfinite(ends_on)
   ), running AS (
    SELECT d,sum(sum(delta)) OVER (ORDER BY d) AS total FROM events GROUP BY d
   ) SELECT 1 FROM running WHERE total>1) THEN
    planning_warnings:=jsonb_build_array(jsonb_build_object(
      'code','HR_ALLOCATION_OVERLAP',
      'message','Alocação salva. Há vínculos simultâneos que somam mais de 100% do turno. Confira as datas e a participação de cada vínculo; as horas dependem das jornadas confirmadas.'));
  END IF;
 END IF;
$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_ADVISORY_LINEAGE_CHANGED';
  END IF;
  definition:=replace(definition,needle,replacement);
  needle := $old$BEGIN
 perms:=private.hr_permissions(s);$old$;
  replacement := $new$planning_warnings jsonb := '[]'::jsonb;
BEGIN
 perms:=private.hr_permissions(s);$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_ADVISORY_DECLARATION_CHANGED';
  END IF;
  definition:=replace(definition,needle,replacement);
  needle := $old$ result:=jsonb_build_object('entity',p_entity,'record',result,'revision',row_revision,'request_id',p_request_id);$old$;
  replacement := $new$ result:=jsonb_build_object('entity',p_entity,'record',result,'revision',row_revision,'request_id',p_request_id);
 IF planning_warnings<>'[]'::jsonb THEN result:=result||jsonb_build_object('warnings',planning_warnings); END IF;$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_ADVISORY_RECEIPT_CHANGED';
  END IF;
  definition:=replace(definition,needle,replacement);
  needle := $old$  AND a.valid_from<=coalesce((body->>'work_date')::date,$old$;
  replacement := $new$  AND (body->>'shift' IS NULL OR split_part(btrim(a.shift),'º',1)=split_part(btrim(body->>'shift'),'º',1))
  AND a.valid_from<=coalesce((body->>'work_date')::date,$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_SCHEDULE_LINEAGE_CHANGED';
  END IF;
  definition:=replace(definition,needle,replacement);
  needle := $old$tstzrange(r.starts_at,r.ends_at,'[)')&&tstzrange((body->>'starts_at')::timestamptz,(body->>'ends_at')::timestamptz,'[)')$old$;
  replacement := $new$r.starts_at<(body->>'ends_at')::timestamptz AND r.ends_at>(body->>'starts_at')::timestamptz$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_SCHEDULE_WINDOW_LINEAGE_CHANGED';
  END IF;
  EXECUTE replace(definition,needle,replacement);

  SELECT pg_get_functiondef('private.people_bulk_create(uuid,text,jsonb,boolean)'::regprocedure) INTO definition;
  needle := 'results := results||jsonb_build_array(saved->''record'');';
  replacement := 'results := results||jsonb_build_array((saved->''record'')||CASE WHEN saved ? ''warnings'' THEN jsonb_build_object(''planning_warnings'',saved->''warnings'') ELSE ''{}''::jsonb END);';
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_ADVISORY_BULK_CHANGED';
  END IF;
  EXECUTE replace(definition,needle,replacement);
  -- The existing public gate exposes metadata only. Publish the UI only after
  -- this same transaction installed the advisory rule and its indexes.
  SELECT pg_get_functiondef('public.get_people_capacity_release_state()'::regprocedure) INTO definition;
  needle := $old$'migration_version','20261012043208','release_version','20261012_people_capacity_v1'$old$;
  replacement := $new$'migration_version','20261123143000','release_version','20261123_people_allocation_advisory_v1'$new$;
  IF (length(definition)-length(replace(definition,needle,'')))/length(needle)<>1 THEN
    RAISE EXCEPTION 'HR_ALLOCATION_RELEASE_LINEAGE_CHANGED';
  END IF;
  EXECUTE replace(definition,needle,replacement);
END $migration$;
