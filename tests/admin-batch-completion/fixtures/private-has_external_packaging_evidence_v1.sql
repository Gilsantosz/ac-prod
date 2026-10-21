CREATE OR REPLACE FUNCTION private.has_external_packaging_evidence_v1(p_piece_id uuid, p_step_code text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  SELECT (coalesce(auth.role() = 'service_role',false) OR EXISTS (
      SELECT 1 FROM public.profiles profile
      WHERE profile.id = auth.uid() AND profile.active IS TRUE
    ))
    AND EXISTS (
      SELECT 1
      FROM sector_workspace.production_pieces visible_piece
      JOIN private.external_packaging_evidence evidence
        ON evidence.piece_id = visible_piece.id
      WHERE visible_piece.id = p_piece_id
        AND (
          (coalesce(auth.role() = 'service_role',false) AND private.ws_requested_sector() IS NULL)
          OR (private.ws_requested_sector() IS NOT NULL AND private.ws_matches_in_sector(
            private.ws_requested_sector(), 'production_pieces', to_jsonb(visible_piece)))
        )
        AND evidence.step_code = coalesce(
          public.normalize_route_step_code(p_step_code), lower(btrim(p_step_code)))
    );
$function$
