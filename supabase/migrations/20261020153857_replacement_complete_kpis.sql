-- Aggregate the entire authorized history before returning one JSON object.
-- A PostgREST row cap must never turn older completed replacements into zero.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';

CREATE FUNCTION public.get_replacement_kpis_v1()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog
AS $function$
 WITH totals AS (
  SELECT count(*) AS total,
   count(*) FILTER (WHERE status IN ('requested','Reposição solicitada')) AS requested,
   count(*) FILTER (WHERE status='under_review') AS under_review,
   count(*) FILTER (WHERE status='approved') AS approved,
   count(*) FILTER (WHERE status='released') AS released,
   count(*) FILTER (WHERE status IN ('in_production','Reposição em produção')) AS in_production,
   count(*) FILTER (WHERE status IN ('completed','Finalizada')) AS completed,
   count(*) FILTER (WHERE status IN ('cancelled','Cancelada')) AS cancelled,
   count(*) FILTER (WHERE status IN ('requested','under_review','approved','released','in_production','Reposição solicitada','Reposição em produção')
    AND created_at < transaction_timestamp() - interval '24 hours') AS delayed,
   coalesce(sum(greatest(extract(epoch FROM completed_at-created_at)/3600,0))
    FILTER (WHERE status IN ('completed','Finalizada') AND completed_at IS NOT NULL AND created_at IS NOT NULL),0) AS completed_hours
  FROM public.replacement_orders
 ) SELECT jsonb_build_object(
   'version',1,'complete',true,'as_of',transaction_timestamp(),
   'total',total,'requested',requested,'underReview',under_review,'approved',approved,
   'released',released,'inProduction',in_production,'completed',completed,'cancelled',cancelled,
   'active',requested+under_review+approved+released+in_production,'closed',completed+cancelled,
   'delayed',delayed,'completedHours',completed_hours,
   'avgHours',CASE WHEN completed>0 THEN round(completed_hours/completed) ELSE 0 END
 ) FROM totals;
$function$;

REVOKE ALL ON FUNCTION public.get_replacement_kpis_v1() FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_replacement_kpis_v1() TO authenticated;
COMMENT ON FUNCTION public.get_replacement_kpis_v1() IS
 'Exact replacement counts and completed history within caller RLS; no row limit, retention cutoff or business mutation.';
NOTIFY pgrst,'reload schema';
COMMIT;
