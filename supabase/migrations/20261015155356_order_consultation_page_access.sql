-- Separate consultation access from Kanban, preserving existing effective grants.
-- No role, sector, cell or write authorization is expanded by this backfill.
UPDATE public.profiles
SET permissions = coalesce(permissions, '{}'::jsonb) || jsonb_build_object(
  'view_order_consultation', CASE WHEN role = 'admin' THEN true
    ELSE coalesce(permissions->'view_traceability', 'false'::jsonb) = 'true'::jsonb END)
WHERE NOT (coalesce(permissions, '{}'::jsonb) ? 'view_order_consultation');

CREATE FUNCTION public.can_view_order_consultation()
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER
SET search_path = pg_catalog AS $function$
  SELECT coalesce((SELECT p.active IS TRUE AND (
    p.role = 'admin' OR coalesce(p.permissions->'view_order_consultation',
      p.permissions->'view_traceability', 'false'::jsonb) = 'true'::jsonb)
    FROM public.profiles p WHERE p.id = (SELECT auth.uid())), false);
$function$;
REVOKE ALL ON FUNCTION public.can_view_order_consultation() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_order_consultation() TO authenticated;
COMMENT ON FUNCTION public.can_view_order_consultation() IS
  'Read-only page access check. Shared production tables retain their existing sector/cell RLS.';

-- Permit an explicitly authorized consultation account to read batch metadata.
-- The existing restrictive workspace policy still intersects this permission.
CREATE POLICY order_consultation_batches_read ON public.promob_import_batches
FOR SELECT TO authenticated USING ((SELECT public.can_view_order_consultation()));
