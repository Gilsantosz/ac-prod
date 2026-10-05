BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.canonical_production_stage_name(text)'::regprocedure)) <> '97b4732534778afe17b216fc33236695' THEN
  RAISE EXCEPTION 'ALERT_CELL_CATALOG_SOURCE_CHANGED';
 END IF;
END $guard$;
-- Existing alerts keep their identity, status, message and history. Correct a
-- cell alias only when its own active sector contains exactly one matching
-- canonical production stage. Unknown/ambiguous labels remain untouched.
WITH matches AS (
 SELECT a.id,min(c.name) cell_name
 FROM public.alert_logs a
 JOIN private.ws_ownership o ON o.relation_name='alert_logs' AND o.resource_id=a.id::text
 JOIN public.sectors s ON s.id=o.sector_id AND s.active
 JOIN public.sector_cells sc ON sc.sector_id=o.sector_id
 JOIN public.cells c ON c.id=sc.cell_id AND c.active IS TRUE
 WHERE coalesce(a.metadata->>'type',split_part(a.signature,':',1)) IN ('stuck_pieces_group','pending_replacement','pending_rework','special_piece','pending_special_piece')
 AND public.canonical_production_stage_name(c.name)=public.canonical_production_stage_name(coalesce(nullif(a.metadata->>'stage',''),a.cell))
 AND NOT EXISTS(SELECT 1 FROM public.sector_cells exact_sc JOIN public.cells exact_c ON exact_c.id=exact_sc.cell_id
  WHERE exact_sc.sector_id=o.sector_id AND lower(btrim(exact_c.name))=lower(btrim(a.cell)))
 GROUP BY a.id HAVING count(*)=1
)
UPDATE public.alert_logs a SET cell=m.cell_name FROM matches m WHERE a.id=m.id;
COMMIT;

