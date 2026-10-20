-- Scope returned alert metadata to an authorized child lot; do not mutate alerts.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
CREATE TABLE IF NOT EXISTS private.mes_alert_context_rollback_v1(
 identity text PRIMARY KEY,original_definition text NOT NULL,optimized_md5 text NOT NULL,
 original_metadata jsonb NOT NULL,summary_md5 text NOT NULL
);
ALTER TABLE private.mes_alert_context_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.mes_alert_context_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $patch$
DECLARE current_definition text; current_metadata jsonb; saved record; summary_hash text;
BEGIN
 SELECT pg_get_functiondef(p.oid),jsonb_build_object('security_definer',p.prosecdef,'volatility',p.provolatile,'config',p.proconfig,'acl',p.proacl::text)
 INTO current_definition,current_metadata FROM pg_proc p WHERE p.oid=to_regprocedure('public.get_mes_dashboard_alerts_v1(jsonb)');
 SELECT md5(pg_get_functiondef(to_regprocedure('public.get_mes_dashboard_summary_v1(jsonb)'))) INTO summary_hash;
 IF current_definition IS NULL OR summary_hash IS DISTINCT FROM 'c71e076954645ff7ef384a0ea1e5af59'
 THEN RAISE EXCEPTION 'MES_ALERT_CONTEXT_SOURCE_CHANGED';END IF;
 SELECT * INTO saved FROM private.mes_alert_context_rollback_v1 WHERE identity='public.get_mes_dashboard_alerts_v1(jsonb)';
 IF FOUND AND md5(current_definition)=saved.optimized_md5 AND current_metadata=saved.original_metadata THEN RETURN;END IF;
 IF FOUND OR md5(current_definition)<>'9f989620dae1a9890339b016dfe7cfd7'
 THEN RAISE EXCEPTION 'MES_ALERT_CONTEXT_SOURCE_CHANGED';END IF;
 EXECUTE $definition$
CREATE OR REPLACE FUNCTION public.get_mes_dashboard_alerts_v1(p_filters jsonb DEFAULT '{}'::jsonb)
 RETURNS SETOF public.alert_logs
 LANGUAGE sql STABLE SECURITY INVOKER
 SET search_path TO 'public','pg_temp'
AS $function$
 WITH params AS MATERIALIZED (
  SELECT coalesce(p_filters,'{}'::jsonb) AS filters,
   coalesce(p_filters ? 'client_lot_id',false) AS context_requested,
   CASE WHEN coalesce(p_filters->>'client_lot_id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    THEN (p_filters->>'client_lot_id')::uuid END AS context_id,
   coalesce(p_filters->>'lot','') AS general_code
 ), target_lots AS MATERIALIZED (
  SELECT l.id,l.lot_code,l.order_number,l.customer_name,l.pcp_import_batch_id,
  coalesce(nullif(l.general_lot_code,''),b.general_lot_code) AS general_code
  FROM sector_workspace.production_lots l
  LEFT JOIN public.promob_import_batches b ON b.id=l.pcp_import_batch_id
  WHERE (SELECT context_requested FROM params) AND l.id=(SELECT context_id FROM params)
  UNION ALL
  SELECT l.id,l.lot_code,l.order_number,l.customer_name,l.pcp_import_batch_id,
  coalesce(nullif(l.general_lot_code,''),b.general_lot_code) AS general_code
  FROM sector_workspace.production_lots l
  LEFT JOIN public.promob_import_batches b ON b.id=l.pcp_import_batch_id
  WHERE NOT(SELECT context_requested FROM params) AND (SELECT general_code FROM params)<>''
  AND coalesce(nullif(l.general_lot_code,''),b.general_lot_code)=(SELECT general_code FROM params)
 ), target_pieces AS MATERIALIZED (
  SELECT p.id,p.lot_id FROM target_lots l
  CROSS JOIN LATERAL (
   SELECT piece.id,piece.lot_id FROM sector_workspace.production_pieces piece
   WHERE piece.lot_id=l.id OFFSET 0
  ) p
 ), scoped AS (
  SELECT a.*,f.context_requested,f.context_id,f.general_code,
   coalesce((SELECT jsonb_agg(p.id ORDER BY p.id)
    FROM target_pieces p
    JOIN (
     SELECT DISTINCT token FROM (
      SELECT value #>> '{}' AS token FROM jsonb_array_elements(
       CASE WHEN jsonb_typeof(a.metadata->'piece_ids')='array' THEN a.metadata->'piece_ids' ELSE '[]'::jsonb END)
      WHERE jsonb_typeof(value)='string'
      UNION ALL SELECT a.metadata->>'piece_id'
      UNION ALL SELECT a.metadata->>'original_piece_id'
     ) tokens WHERE token IS NOT NULL
    ) ids ON ids.token=p.id::text
   ),'[]'::jsonb) AS scoped_ids
  FROM sector_workspace.alert_logs a CROSS JOIN params f
  WHERE (coalesce(f.filters->>'cell','')='' OR a.cell=f.filters->>'cell')
   AND (coalesce(f.filters->>'severity','')='' OR a.severity=f.filters->>'severity')
   AND (coalesce(f.filters->>'type','')='' OR coalesce(nullif(a.metadata->>'type',''),split_part(coalesce(a.signature,'alerta'),':',1))=f.filters->>'type')
   AND (coalesce(f.filters->>'search','')='' OR strpos(lower(concat_ws(' ',a.message,a.metadata->>'order_number',a.metadata->>'client_lot_code',a.metadata->>'lot_code',a.metadata->>'customer_name',a.metadata->>'piece_uid',a.metadata->>'traceability_code')),lower(f.filters->>'search'))>0)
   AND (NOT(f.filters ? 'resolved') OR coalesce(a.resolved,false)=(f.filters->>'resolved')::boolean)
   AND (coalesce(f.filters->>'day','')='' OR (coalesce(a.triggered_at,a.created_at) AT TIME ZONE 'America/Sao_Paulo')::date=(f.filters->>'day')::date)
 ), matched AS (
  SELECT a.* FROM scoped a
  WHERE (NOT a.context_requested OR (
   EXISTS(SELECT 1 FROM target_lots l WHERE l.id=a.context_id)
   AND(a.metadata->>'lot_id'=a.context_id::text OR a.metadata->>'client_lot_id'=a.context_id::text OR jsonb_array_length(a.scoped_ids)>0)
  ))
  AND(a.general_code='' OR
   CASE WHEN a.context_requested THEN EXISTS(SELECT 1 FROM target_lots l WHERE l.id=a.context_id AND l.general_code=a.general_code)
   ELSE a.metadata->>'general_lot_code'=a.general_code OR (
    coalesce(a.metadata->>'general_lot_code','')='' AND (
     EXISTS(SELECT 1 FROM target_lots l WHERE a.metadata->>'lot_id'=l.id::text OR a.metadata->>'client_lot_id'=l.id::text)
     OR jsonb_array_length(a.scoped_ids)>0
    )
   ) END)
 )
 SELECT a.id,a.rule_id,a.message,a.triggered_at,a.resolved,a.resolved_by,a.cell,a.severity,a.resolved_at,
  CASE WHEN NOT a.context_requested THEN a.metadata ELSE
   (CASE WHEN jsonb_typeof(a.metadata)='object' THEN a.metadata ELSE '{}'::jsonb END
    -'piece_ids'-'piece_count'-'lot_id'-'client_lot_id'-'lot_code'-'client_lot_code'-'order_number'-'customer_name'-'general_lot_id'-'general_lot_code'
    -CASE WHEN a.scoped_ids ? coalesce(a.metadata->>'piece_id','') THEN ARRAY[]::text[] ELSE ARRAY['piece_id','piece_uid','traceability_code'] END
    -CASE WHEN a.scoped_ids ? coalesce(a.metadata->>'original_piece_id','') THEN ARRAY[]::text[] ELSE ARRAY['original_piece_id'] END)
   || (SELECT jsonb_build_object(
    'piece_ids',a.scoped_ids,'piece_count',jsonb_array_length(a.scoped_ids),
    'context_scoped',true,'context_client_lot_id',l.id,
    'lot_id',l.id,'client_lot_id',l.id,'lot_code',l.lot_code,'client_lot_code',l.lot_code,
    'order_number',l.order_number,'customer_name',l.customer_name,
    'general_lot_id',l.pcp_import_batch_id,'general_lot_code',l.general_code
   ) FROM target_lots l WHERE l.id=a.context_id)
  END AS metadata,
  a.date,a.signature,a.source,a.condition_active,a.first_triggered_at,a.last_detected_at,a.occurrence_count,
  a.resolution_source,a.resolution_note,a.created_at,a.updated_at,a.created_by
 FROM matched a;
$function$;
 $definition$;
 INSERT INTO private.mes_alert_context_rollback_v1 VALUES(
 'public.get_mes_dashboard_alerts_v1(jsonb)',current_definition,
 md5(pg_get_functiondef(to_regprocedure('public.get_mes_dashboard_alerts_v1(jsonb)'))),current_metadata,summary_hash);
END;$patch$;
COMMIT;
