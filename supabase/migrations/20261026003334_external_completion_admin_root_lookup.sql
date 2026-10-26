-- refresh_pcp_batch_progress validates each logical root against this proof.
-- The old import-first indexes force repeated scans of unrelated decisions.
-- Keep the proof function and every authorization/audit predicate unchanged.
CREATE INDEX external_packaging_admin_root_lookup
 ON private.external_packaging_decisions(root_piece_id,import_id)
 WHERE processed AND action='complete'
  AND match_context->>'admin_metric_eligible'='true';
