-- Run one bounded batch as the database owner after the projection migration.
-- Repeat until the separate eligible-without-projection count is zero.
-- Row locks prevent a concurrent invalidation from leaving a stale projection;
-- SKIP LOCKED lets active reconciliation transactions continue first.
BEGIN;
SET LOCAL lock_timeout='1s';
SET LOCAL statement_timeout='5s';
WITH started AS MATERIALIZED (
 SELECT clock_timestamp() at
), chosen AS MATERIALIZED (
 SELECT decision.id,decision.apply_before_state,decision.after_state,
  decision.import_id,decision.piece_id,decision.root_piece_id,decision.route_prefix,decision.match_context
 FROM private.external_packaging_decisions decision
 WHERE decision.processed AND decision.action='complete'
  AND decision.result='externally_completed'
  AND NOT EXISTS(SELECT 1 FROM private.external_completion_decision_projections projection
    WHERE projection.decision_id=decision.id AND projection.metadata_ready)
 ORDER BY decision.id
 LIMIT 1000
 FOR SHARE OF decision SKIP LOCKED
), inserted AS (
 INSERT INTO private.external_completion_decision_projections
  (decision_id,before_projection,after_projection,import_id,piece_id,root_piece_id,route_prefix,match_context,metadata_ready)
 SELECT chosen.id,
  private.external_completion_snapshot_projection_v1(chosen.apply_before_state,true),
  private.external_completion_snapshot_projection_v1(chosen.after_state,false),
  chosen.import_id,chosen.piece_id,chosen.root_piece_id,chosen.route_prefix,chosen.match_context,true
 FROM chosen CROSS JOIN started
 ON CONFLICT(decision_id) DO UPDATE SET before_projection=EXCLUDED.before_projection,after_projection=EXCLUDED.after_projection,
  import_id=EXCLUDED.import_id,piece_id=EXCLUDED.piece_id,root_piece_id=EXCLUDED.root_piece_id,
  route_prefix=EXCLUDED.route_prefix,match_context=EXCLUDED.match_context,metadata_ready=true
 WHERE NOT private.external_completion_decision_projections.metadata_ready
 RETURNING decision_id
)
SELECT (SELECT count(*) FROM chosen) selected_rows,count(*) inserted_rows,
 extract(epoch FROM clock_timestamp()-(SELECT at FROM started)) elapsed_seconds
FROM inserted;
COMMIT;
