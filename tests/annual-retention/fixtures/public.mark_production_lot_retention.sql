CREATE OR REPLACE FUNCTION public.mark_production_lot_retention()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IN ('closed', 'shipped', 'cancelled')
     AND (
       OLD.status IS DISTINCT FROM NEW.status
       OR NEW.closed_at IS NULL
     ) THEN
    NEW.closed_at := COALESCE(NEW.closed_at, NEW.actual_end, now());
    NEW.retention_until := COALESCE(
      NEW.retention_until,
      NEW.closed_at + interval '36 months'
    );
  ELSIF NEW.status NOT IN ('closed', 'shipped', 'cancelled')
        AND OLD.status IS DISTINCT FROM NEW.status THEN
    NEW.closed_at := NULL;
    NEW.retention_until := NULL;
  END IF;

  RETURN NEW;
END;
$function$
