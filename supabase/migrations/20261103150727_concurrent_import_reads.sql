-- Restrict the dashboard's snapshot hashes to their authorized batch keys.
-- All permission checks, snapshot fields, source evidence and calculations stay
-- in the existing functions; the change only affects access paths.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='30s';
CREATE INDEX IF NOT EXISTS external_packaging_completed_time_v1
 ON private.external_packaging_decisions(import_id,processed_at)
 WHERE processed AND action='complete' AND result='externally_completed';
DO $optimize$
DECLARE source text;
BEGIN
 source:=pg_get_functiondef('private.dashboard_external_completion_manifest_v2(date,date)'::regprocedure);
 IF md5(source)='cdac629eb09dbb4f2c944706d0487cdf' THEN RETURN; END IF;
 IF md5(source)<>'893d18f6e1bc4aefc2623b9a059fba49' THEN RAISE EXCEPTION 'CONCURRENT_IMPORT_READ_BASELINE_CHANGED'; END IF;
 source:=replace(source,'SELECT string_agg(CASE WHEN r.id IN(SELECT id FROM eligible_keys) THEN r.id::text||'':''||coalesce(extract(epoch FROM r.processed_at)::text,''null'') END,''/'' ORDER BY r.id)
  FROM private.external_packaging_decisions r WHERE r.processed AND r.action IN(''complete'',''missing'')','SELECT string_agg(r.id::text||'':''||coalesce(extract(epoch FROM r.processed_at)::text,''null''),''/'' ORDER BY r.id)
  FROM private.external_packaging_decisions r WHERE r.processed AND r.action IN(''complete'',''missing'') AND r.id IN(SELECT id FROM eligible_keys)');
 source:=replace(source,'coalesce((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys),false)','((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys))');
 source:=replace(source,'coalesce((i.batch_id,d.piece_id) IN(SELECT pcp_import_batch_id,id FROM scoped_pieces),false)','(i.batch_id,d.piece_id) IN(SELECT pcp_import_batch_id,id FROM scoped_pieces)');
 source:=replace(source,'coalesce((r.id IN(SELECT import_id FROM scoped_imports WHERE batch_id IN(SELECT batch_id FROM batch_scopes))),false)','(r.id IN(SELECT import_id FROM scoped_imports WHERE batch_id IN(SELECT batch_id FROM batch_scopes)))');
 source:=replace(source,'coalesce((r.decision_id IN(SELECT id FROM eligible_keys)),false)','(r.decision_id IN(SELECT id FROM eligible_keys))');
 source:=replace(source,'coalesce((((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys))),false)','(((r.import_id,r.piece_id) IN(SELECT import_id,piece_id FROM eligible_keys)))');
 source:=replace(source,'coalesce((r.batch_id IN(SELECT batch_id FROM batch_scopes)),false)','(r.batch_id IN(SELECT batch_id FROM batch_scopes))');
 source:=replace(source,'coalesce((r.id IN(SELECT legacy_production_lot_item_id FROM scoped_pieces) AND r.lot_id IN(SELECT id FROM scoped_lots)),false)','(r.id IN(SELECT legacy_production_lot_item_id FROM scoped_pieces) AND r.lot_id IN(SELECT id FROM scoped_lots))');
 source:=replace(source,'coalesce((r.status=''approved'' AND r.piece_id IN(SELECT piece_id FROM eligible_keys)),false)','(r.status=''approved'' AND r.piece_id IN(SELECT piece_id FROM eligible_keys))');
 source:=replace(source,'coalesce((r.event_type=''finish'' AND r.quantity>0 AND r.lot_id IN(SELECT id FROM scoped_lots)),false)','(r.event_type=''finish'' AND r.quantity>0 AND r.lot_id IN(SELECT id FROM scoped_lots))');
 source:=replace(source,'coalesce((coalesce(r.approval_status,''valid'') IN(''valid'',''approved'')
 AND (coalesce(r.is_manual,false) OR coalesce(r.entry_mode,''manual'') IN(''manual'',''manual_entry'',''aggregate'',''manual_lot'') OR r.source IN(''manual'',''manual_entry''))
 AND greatest(coalesce(r.produced,0),coalesce(r.realized_quantity,0),coalesce(r.edge_meters,0),coalesce(r.sheet_count,0))>0
 AND EXISTS(SELECT 1 FROM scoped_lots l WHERE r.lot_id=l.id OR r.production_order_id=coalesce(l.production_order_id,l.order_id)
  OR (r.pcp_import_batch_id=l.pcp_import_batch_id AND r.lot_id IS NULL AND r.production_order_id IS NULL))),false)','(coalesce(r.approval_status,''valid'') IN(''valid'',''approved'')
 AND (coalesce(r.is_manual,false) OR coalesce(r.entry_mode,''manual'') IN(''manual'',''manual_entry'',''aggregate'',''manual_lot'') OR r.source IN(''manual'',''manual_entry''))
 AND greatest(coalesce(r.produced,0),coalesce(r.realized_quantity,0),coalesce(r.edge_meters,0),coalesce(r.sheet_count,0))>0
 AND EXISTS(SELECT 1 FROM scoped_lots l WHERE r.lot_id=l.id OR r.production_order_id=coalesce(l.production_order_id,l.order_id)
  OR (r.pcp_import_batch_id=l.pcp_import_batch_id AND r.lot_id IS NULL AND r.production_order_id IS NULL)))');
 source:=replace(source,'coalesce((true),false)','(true)');
 IF md5(source)<>'cdac629eb09dbb4f2c944706d0487cdf' THEN RAISE EXCEPTION 'CONCURRENT_IMPORT_READ_REWRITE_INVALID'; END IF;
 EXECUTE source;
END $optimize$;
NOTIFY pgrst,'reload schema';
COMMIT;
