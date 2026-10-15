-- Preserve the existing headerless trusted-maintenance read contract in the plan.
CREATE TABLE IF NOT EXISTS private.ws_trusted_read_rollback_v1(
 relation_name text PRIMARY KEY,original_view text NOT NULL,optimized_view text NOT NULL,original_policy text NOT NULL
);
ALTER TABLE private.ws_trusted_read_rollback_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.ws_trusted_read_rollback_v1 FROM PUBLIC,anon,authenticated,service_role;
DO $upgrade$
DECLARE relation text;body text;revised text;predicate text;policy_body text; saved record;
 trusted text:=$trusted$(SELECT private.ws_requested_sector()) IS NULL AND ((SELECT auth.role())='service_role' OR (SELECT auth.role()) IS NULL AND (SELECT auth.uid()) IS NULL)$trusted$;
BEGIN
 FOREACH relation IN ARRAY ARRAY['production_entries','production_pieces','production_stage_readings','production_collection_events','production_lots','alert_logs'] LOOP
 IF to_regclass(format('sector_workspace.%I',relation)) IS NULL THEN CONTINUE;END IF;
 body:=pg_get_viewdef(to_regclass(format('sector_workspace.%I',relation)),true);
 SELECT pg_get_expr(p.polqual,p.polrelid) INTO policy_body FROM pg_policy p WHERE p.polrelid=to_regclass(format('public.%I',relation)) AND p.polname='workspace_selected_read' AND p.polcmd='r' AND NOT p.polpermissive;
 IF policy_body IS NULL OR strpos(policy_body,'ws_authorized_ownership_v2')=0 THEN RAISE EXCEPTION 'WORKSPACE_TRUSTED_READ_POLICY_CHANGED';END IF;
 SELECT * INTO saved FROM private.ws_trusted_read_rollback_v1 r WHERE r.relation_name=relation;
 IF FOUND AND policy_body<>saved.original_policy THEN RAISE EXCEPTION 'WORKSPACE_TRUSTED_READ_POLICY_DRIFT';END IF;
 IF FOUND AND body=saved.optimized_view THEN CONTINUE;END IF;
 IF FOUND AND body<>saved.original_view OR strpos(body,'ws_authorized_ownership_v2')=0 OR strpos(body,'ws_authorized_unowned_v2')=0 THEN RAISE EXCEPTION 'WORKSPACE_TRUSTED_READ_BASELINE_CHANGED: %',relation;END IF;
 predicate:=format('EXISTS(SELECT 1 FROM private.ws_authorized_ownership_v2 a WHERE a.relation_name=%L AND a.resource_id=r.id::text) OR EXISTS(SELECT 1 FROM private.ws_authorized_unowned_v2 u WHERE u.relation_name=%L AND u.resource_id=r.id)',relation,relation);
 revised:=format('SELECT r.* FROM public.%I r WHERE CASE WHEN %s THEN true ELSE (%s) END',relation,trusted,predicate);
 INSERT INTO private.ws_trusted_read_rollback_v1 VALUES(relation,body,'',policy_body) ON CONFLICT DO NOTHING;
 EXECUTE format('CREATE OR REPLACE VIEW sector_workspace.%I WITH(security_barrier=true,security_invoker=true) AS %s',relation,revised);
 UPDATE private.ws_trusted_read_rollback_v1 r SET optimized_view=pg_get_viewdef(to_regclass(format('sector_workspace.%I',relation)),true) WHERE r.relation_name=relation;
 END LOOP;
END;$upgrade$;
