BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
-- Business mapping explicitly confirmed by the user: special Maranello and
-- Sorrento doors and Gallardos recessed handles are manual joinery.
-- Apply only to already-owned alerts and one existing active joinery cell.
WITH matches AS (
 SELECT a.id,min(c.name) cell_name
 FROM public.alert_logs a
 JOIN private.ws_ownership o ON o.relation_name='alert_logs' AND o.resource_id=a.id::text
 JOIN public.sectors s ON s.id=o.sector_id AND s.active
 JOIN public.sector_cells sc ON sc.sector_id=o.sector_id
 JOIN public.cells c ON c.id=sc.cell_id AND c.active IS TRUE
 WHERE public.normalize_production_name(coalesce(nullif(a.metadata->>'stage',''),a.cell))
  IN ('maranello','sorrento','gallardos','puxadorescavagallardos','puxadorcavagallardos')
 AND coalesce(a.metadata->>'type',split_part(a.signature,':',1)) IN ('stuck_pieces_group','pending_rework','special_piece','pending_special_piece')
 AND public.canonical_production_stage_name(c.name)='joinery'
 GROUP BY a.id HAVING count(*)=1
)
UPDATE public.alert_logs a SET cell=m.cell_name FROM matches m WHERE a.id=m.id AND a.cell IS DISTINCT FROM m.cell_name;
COMMIT;

