-- PCP V3 is additive. No industrial table, trigger, queue or counter is changed.
-- Flag starts closed; enable only after the isolated acceptance suite/homologation.
CREATE TABLE private.pcp_v3_rollout (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  enabled boolean NOT NULL DEFAULT false,
  sector_ids uuid[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
INSERT INTO private.pcp_v3_rollout(id) VALUES(true);
REVOKE ALL ON private.pcp_v3_rollout FROM PUBLIC, anon, authenticated;
ALTER TABLE private.pcp_v3_rollout ENABLE ROW LEVEL SECURITY;

CREATE TABLE private.pcp_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL REFERENCES public.sectors(id),
  source_batch_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  current_revision_id uuid,
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(id,sector_id)
);
CREATE TABLE private.pcp_plan_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL,
  sector_id uuid NOT NULL,
  number integer NOT NULL CHECK(number > 0),
  status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','published','superseded','cancelled')),
  tasks jsonb NOT NULL DEFAULT '[]' CHECK(jsonb_typeof(tasks)='array'),
  created_by uuid NOT NULL REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  published_by uuid REFERENCES auth.users(id),
  published_at timestamptz,
  reason text,
  FOREIGN KEY(plan_id,sector_id) REFERENCES private.pcp_plans(id,sector_id),
  UNIQUE(plan_id,number), UNIQUE(id,plan_id,sector_id)
);
CREATE UNIQUE INDEX pcp_one_draft ON private.pcp_plan_revisions(plan_id) WHERE status='draft';
CREATE UNIQUE INDEX pcp_one_published ON private.pcp_plan_revisions(plan_id) WHERE status='published';
ALTER TABLE private.pcp_plans ADD CONSTRAINT pcp_current_revision_fk
  FOREIGN KEY(current_revision_id,id,sector_id) REFERENCES private.pcp_plan_revisions(id,plan_id,sector_id);
CREATE INDEX pcp_plans_source ON private.pcp_plans(sector_id,source_batch_id,created_at DESC);
CREATE TABLE private.pcp_plan_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  revision_id uuid NOT NULL REFERENCES private.pcp_plan_revisions(id),
  sector_id uuid NOT NULL REFERENCES public.sectors(id),
  task_id uuid NOT NULL,
  root_piece_id uuid NOT NULL,
  effective_piece_id uuid NOT NULL,
  stage_code text NOT NULL,
  production_cycle integer NOT NULL CHECK(production_cycle > 0),
  unit text NOT NULL CHECK(unit IN ('pieces','meters','sheets','covers')),
  quantity numeric(16,3) NOT NULL CHECK(quantity > 0),
  UNIQUE(revision_id,task_id,root_piece_id,stage_code,production_cycle)
);
CREATE INDEX pcp_allocation_operation ON private.pcp_plan_allocations(root_piece_id,stage_code,production_cycle,revision_id);
CREATE INDEX pcp_allocation_revision ON private.pcp_plan_allocations(revision_id);
CREATE TABLE private.pcp_plan_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sector_id uuid NOT NULL,
  plan_id uuid NOT NULL REFERENCES private.pcp_plans(id),
  revision_id uuid NOT NULL REFERENCES private.pcp_plan_revisions(id),
  action text NOT NULL CHECK(action IN ('save','fork','publish','cancel')),
  request_id uuid NOT NULL,
  fingerprint text NOT NULL,
  result jsonb NOT NULL,
  actor_id uuid NOT NULL REFERENCES auth.users(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(sector_id,actor_id,action,request_id)
);
CREATE INDEX pcp_audit_plan ON private.pcp_plan_audit(plan_id,created_at DESC);
CREATE TABLE public.pcp_plan_notifications (
  plan_id uuid PRIMARY KEY REFERENCES private.pcp_plans(id),
  sector_id uuid NOT NULL REFERENCES public.sectors(id),
  version integer NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE public.pcp_plan_notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.pcp_plan_notifications FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.pcp_plan_notifications TO authenticated;

-- Independent capabilities, using the existing manage_pcp permission as the
-- edit contract. Publishing additionally requires a decision role or an
-- explicit publish_pcp_plans grant. No profile permission is backfilled.
CREATE FUNCTION private.pcp_can(p_sector uuid,p_action text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce(auth.uid() IS NOT NULL
   AND p_sector=private.ws_requested_sector()
   AND private.sector_can_read(p_sector)
   AND public.has_permission('view_pcp')
   AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
   AND CASE p_action WHEN 'view' THEN true
     WHEN 'edit' THEN public.has_permission('manage_pcp')
     WHEN 'publish' THEN public.has_permission('manage_pcp') AND
       (public.has_permission('publish_pcp_plans') OR EXISTS(
         SELECT 1 FROM public.profiles WHERE id=auth.uid() AND role IN ('admin','manager') AND active IS TRUE))
     ELSE false END,false);
$f$;
REVOKE ALL ON FUNCTION private.pcp_can(uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.pcp_can(uuid,text) TO authenticated;
-- Realtime authorizes with the user's JWT, without the REST workspace header.
-- Only plan identifiers/version are emitted. REST honors an explicit workspace;
-- headerless Realtime still requires active membership and the PCP view grant.
CREATE FUNCTION private.pcp_notification_can(p_sector uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
 SELECT coalesce(auth.uid() IS NOT NULL AND private.sector_can_read(p_sector)
   AND public.has_permission('view_pcp')
   AND EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
   AND (private.ws_requested_sector() IS NULL OR private.ws_requested_sector()=p_sector),false);
$f$;
CREATE POLICY pcp_notification_read ON public.pcp_plan_notifications FOR SELECT TO authenticated
  USING(private.pcp_notification_can(sector_id));
DO $realtime$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_publication WHERE pubname='supabase_realtime') THEN
   ALTER PUBLICATION supabase_realtime ADD TABLE public.pcp_plan_notifications;
 END IF;
END $realtime$;

DO $rls$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['pcp_plans','pcp_plan_revisions','pcp_plan_allocations','pcp_plan_audit'] LOOP
   EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON private.%I FROM PUBLIC,anon,authenticated',t);
   EXECUTE format('GRANT SELECT ON private.%I TO authenticated',t);
   EXECUTE format('CREATE POLICY pcp_read ON private.%I FOR SELECT TO authenticated USING(private.pcp_can(sector_id,''view''))',t);
   EXECUTE format('CREATE VIEW public.%I WITH(security_invoker=true,security_barrier=true) AS SELECT * FROM private.%I',t,t);
   EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC,anon,authenticated',t);
   EXECUTE format('GRANT SELECT ON public.%I TO authenticated',t);
 END LOOP;
END $rls$;

CREATE FUNCTION private.pcp_assert(p_sector uuid,p_action text,p_batch uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
BEGIN
 IF NOT private.pcp_can(p_sector,p_action) THEN
   RAISE EXCEPTION 'PCP_ACCESS_DENIED' USING errcode='42501';
 END IF;
 IF NOT EXISTS(SELECT 1 FROM private.pcp_v3_rollout WHERE id AND enabled AND p_sector=ANY(sector_ids)) THEN
   RAISE EXCEPTION 'PCP_V3_DISABLED' USING errcode='42501';
 END IF;
 IF p_batch IS NOT NULL AND NOT EXISTS(SELECT 1 FROM public.promob_import_batches b
   WHERE b.id=p_batch AND private.ws_matches_in_sector(p_sector,'promob_import_batches',to_jsonb(b))) THEN
   RAISE EXCEPTION 'PCP_SOURCE_NOT_ACCESSIBLE' USING errcode='42501';
 END IF;
END $f$;

-- The public API is an invoker wrapper; privilege is confined to private.
CREATE FUNCTION private.pcp_v3_context() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE sector uuid:=private.ws_requested_sector(); BEGIN
 IF NOT private.pcp_can(sector,'view') THEN RAISE EXCEPTION 'PCP_ACCESS_DENIED' USING errcode='42501'; END IF;
 RETURN jsonb_build_object('version',3,'sector_id',sector,'enabled',EXISTS(
   SELECT 1 FROM private.pcp_v3_rollout WHERE id AND enabled AND sector=ANY(sector_ids)),
   'can_edit',private.pcp_can(sector,'edit'),'can_publish',private.pcp_can(sector,'publish'));
END $f$;

CREATE FUNCTION public.get_pcp_v3_context() RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_v3_context();
$f$;

-- Canonical route precedence and replacement accounting are reused. A root
-- and its replacement represent one requirement. No scan count is summed.
-- completed_steps is the canonical state updated by the decision transaction.
CREATE FUNCTION private.pcp_operations(p_sector uuid,p_batch uuid,p_stage text,p_unit text)
RETURNS TABLE(root_id uuid,effective_id uuid,order_id uuid,cycle integer,amount numeric,
  completed boolean,blocked boolean,prerequisites text[],state_token text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 WITH scoped AS MATERIALIZED (
   SELECT root.*,accounting.effective_piece_id,accounting.replacement_pending,
     effective.completed_steps AS valid_steps,effective.status AS effective_status,
     effective.is_blocked AS effective_blocked,effective.updated_at AS effective_updated_at,
     public.canonicalize_production_route(root.route_steps) AS canonical_route,
     public.canonicalize_production_route(effective.completed_steps) AS canonical_completed
   FROM public.production_piece_accounting_for_scope(p_batch,NULL::uuid) accounting
   JOIN public.production_pieces root ON root.id=accounting.root_piece_id
   LEFT JOIN public.production_pieces effective ON effective.id=accounting.effective_piece_id
   WHERE root.pcp_import_batch_id=p_batch
     AND lower(coalesce(root.status,'')) NOT IN ('cancelled','canceled')
     AND private.ws_matches_in_sector(p_sector,'production_pieces',to_jsonb(root))
     AND (effective.id IS NULL OR private.ws_matches_in_sector(p_sector,'production_pieces',to_jsonb(effective)))
 ), cycles AS MATERIALIZED (
   SELECT r.piece_id,max(coalesce(r.production_cycle,1)) AS cycle
   FROM public.production_stage_readings r JOIN scoped s ON s.effective_piece_id=r.piece_id
   WHERE r.status IN ('approved','rejected','duplicated','blocked') GROUP BY r.piece_id
 ), operations AS (
   SELECT s.*,coalesce(c.cycle,1)::integer AS cycle,
     ARRAY(SELECT stage FROM unnest(ARRAY['cut','edge','drill','cnc','joinery','separation','packaging','shipping']) WITH ORDINALITY t(stage,position)
       WHERE position < array_position(ARRAY['cut','edge','drill','cnc','joinery','separation','packaging','shipping'],p_stage)
         AND public.piece_requires_routing_step(stage,s.canonical_route,s.requires_cut,s.requires_edge,s.requires_cnc,
           coalesce(s.requires_joinery,false) OR coalesce(s.manual_joinery,false),s.requires_separation,s.requires_packaging)
         AND NOT stage=ANY(s.canonical_completed)) AS prerequisites,
     CASE WHEN EXISTS(SELECT 1 FROM public.manual_production_records m
         WHERE m.pcp_import_batch_id=p_batch AND m.stage_code=p_stage AND m.traceability_type='aggregate_untraceable'
           AND coalesce(m.status,'approved')='approved' AND m.quantity>0) THEN NULL::numeric
       WHEN s.manual_joinery IS TRUE AND p_stage='joinery' THEN NULL::numeric
       WHEN p_unit='pieces' THEN 1::numeric
       WHEN p_unit='meters' AND p_stage='edge' AND coalesce(s.width,0)>0 AND coalesce(s.height,0)>0 THEN
         ((CASE WHEN nullif(btrim(coalesce(s.edge_front,'')),'') IS NOT NULL AND lower(btrim(s.edge_front)) NOT IN ('0','false','nao','não','-','n','sem fita') THEN s.width ELSE 0 END
         + CASE WHEN nullif(btrim(coalesce(s.edge_back,'')),'') IS NOT NULL AND lower(btrim(s.edge_back)) NOT IN ('0','false','nao','não','-','n','sem fita') THEN s.width ELSE 0 END
         + CASE WHEN nullif(btrim(coalesce(s.edge_left,'')),'') IS NOT NULL AND lower(btrim(s.edge_left)) NOT IN ('0','false','nao','não','-','n','sem fita') THEN s.height ELSE 0 END
         + CASE WHEN nullif(btrim(coalesce(s.edge_right,'')),'') IS NOT NULL AND lower(btrim(s.edge_right)) NOT IN ('0','false','nao','não','-','n','sem fita') THEN s.height ELSE 0 END)/1000)::numeric
       ELSE NULL::numeric END AS amount
   FROM scoped s LEFT JOIN cycles c ON c.piece_id=s.effective_piece_id
   WHERE public.piece_requires_routing_step(p_stage,s.canonical_route,s.requires_cut,s.requires_edge,s.requires_cnc,
     coalesce(s.requires_joinery,false) OR coalesce(s.manual_joinery,false),s.requires_separation,s.requires_packaging)
 )
 SELECT id,effective_piece_id,production_order_id,cycle,round(amount,3),
   coalesce(p_stage=ANY(canonical_completed),false),
   coalesce(is_blocked,false) OR coalesce(effective_blocked,false) OR effective_piece_id IS NULL
     OR lower(coalesce(effective_status,'')) IN ('rejected','cancelled','canceled'),prerequisites,
   md5(jsonb_build_array(id,effective_piece_id,cycle,canonical_route,canonical_completed,
     is_blocked,effective_blocked,effective_status,updated_at,effective_updated_at,amount)::text)
 FROM operations;
$f$;

CREATE FUNCTION private.pcp_balance(p_sector uuid,p_batch uuid,p_stage text,p_unit text,p_exclude_plan uuid DEFAULT NULL)
RETURNS TABLE(order_id uuid,pieces bigint,required bigint,confirmed bigint,blocked bigint,prerequisites bigint,
  committed numeric,own_pending numeric,available numeric,unit_unavailable boolean,snapshot_token text)
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 WITH operations AS MATERIALIZED (SELECT * FROM private.pcp_operations(p_sector,p_batch,p_stage,p_unit)),
 reservations AS (
   SELECT a.root_piece_id,a.stage_code,a.production_cycle,
     sum(a.quantity) FILTER(WHERE p.id IS DISTINCT FROM p_exclude_plan AND a.unit=p_unit) AS reserved,
     bool_or(p.id IS DISTINCT FROM p_exclude_plan AND a.unit<>p_unit) AS other_unit,
     sum(a.quantity) FILTER(WHERE p.id=p_exclude_plan AND a.unit=p_unit) AS own_reserved
   FROM private.pcp_plan_allocations a
   JOIN private.pcp_plans p ON p.current_revision_id=a.revision_id AND p.sector_id=p_sector
   JOIN private.pcp_plan_revisions r ON r.id=a.revision_id AND r.status='published'
   WHERE p.source_batch_id=p_batch
   GROUP BY a.root_piece_id,a.stage_code,a.production_cycle
 ), counts AS (
   SELECT production_order_id,count(*) AS pieces FROM public.production_pieces root
   WHERE root.pcp_import_batch_id=p_batch AND coalesce(root.is_replacement,false)=false
     AND private.ws_matches_in_sector(p_sector,'production_pieces',to_jsonb(root))
     AND lower(coalesce(root.status,'')) NOT IN ('cancelled','canceled') GROUP BY production_order_id
 )
 SELECT o.order_id,max(c.pieces),count(*),count(*) FILTER(WHERE o.completed),
   count(*) FILTER(WHERE NOT o.completed AND o.blocked),
   count(*) FILTER(WHERE NOT o.completed AND cardinality(o.prerequisites)>0),
   coalesce(sum(CASE WHEN r.other_unit THEN o.amount ELSE least(o.amount,coalesce(r.reserved,0)) END) FILTER(WHERE NOT o.completed),0),
   coalesce(sum(least(o.amount,coalesce(r.own_reserved,0))) FILTER(WHERE NOT o.completed),0),
   coalesce(sum(CASE WHEN r.other_unit THEN 0 ELSE greatest(0,o.amount-coalesce(r.reserved,0)) END) FILTER(WHERE NOT o.completed AND NOT o.blocked),0),
   bool_or(o.amount IS NULL OR o.amount<=0),
   md5(string_agg(o.state_token||':'||coalesce(r.reserved,0)::text||':'||coalesce(r.other_unit,false)::text,',' ORDER BY o.root_id))
 FROM operations o LEFT JOIN counts c ON c.production_order_id=o.order_id
 LEFT JOIN reservations r ON r.root_piece_id=o.root_id AND r.stage_code=p_stage AND r.production_cycle=o.cycle
 GROUP BY o.order_id;
$f$;

CREATE FUNCTION private.pcp_orders(p_sector uuid,p_batch uuid,p_stage text,p_unit text,p_plan uuid,p_search text,p_page integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE result jsonb; BEGIN
 PERFORM private.pcp_assert(p_sector,'view',p_batch);
 IF p_stage NOT IN ('cut','edge','drill','cnc','joinery','separation','packaging','shipping')
   OR p_unit NOT IN ('pieces','meters','sheets','covers') OR p_page<0 THEN RAISE EXCEPTION 'PCP_INVALID_FILTER'; END IF;
 IF p_plan IS NOT NULL AND NOT EXISTS(SELECT 1 FROM private.pcp_plans
   WHERE id=p_plan AND sector_id=p_sector AND source_batch_id=p_batch) THEN RAISE EXCEPTION 'PCP_PLAN_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 WITH matching AS MATERIALIZED (
   SELECT b.*,o.order_code,o.status FROM private.pcp_balance(p_sector,p_batch,p_stage,p_unit,p_plan) b
   JOIN public.production_orders o ON o.id=b.order_id
   WHERE private.ws_matches_in_sector(p_sector,'production_orders',to_jsonb(o))
     AND (coalesce(p_search,'')='' OR strpos(lower(o.order_code),lower(p_search))>0)
 ), page AS(SELECT * FROM matching ORDER BY order_code,order_id LIMIT 25 OFFSET p_page*25)
 SELECT jsonb_build_object('count',(SELECT count(*) FROM matching),'page',p_page,
   'rows',coalesce((SELECT jsonb_agg(to_jsonb(page)) FROM page),'[]'::jsonb)) INTO result;
 RETURN result;
END $f$;
CREATE FUNCTION public.get_pcp_v3_orders(p_sector_id uuid,p_batch_id uuid,p_stage text,p_unit text,
 p_plan_id uuid DEFAULT NULL,p_search text DEFAULT '',p_page integer DEFAULT 0) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_orders(p_sector_id,p_batch_id,p_stage,p_unit,p_plan_id,p_search,p_page);
$f$;

CREATE FUNCTION private.pcp_source(p_sector uuid,p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE source jsonb; BEGIN
 PERFORM private.pcp_assert(p_sector,'view',p_batch);
 SELECT jsonb_build_object('id',b.id,'file_name',b.file_name,'general_lot_code',b.general_lot_code,'status',b.status,
   'partial',b.status NOT IN ('imported','completed','processed') OR coalesce(b.total_errors,0)>0,
   'original_storage_path',coalesce(b.original_storage_path,b.raw_xml_storage_path),
   'orders',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',o.id,'order_code',o.order_code)),'[]')
     FROM public.production_orders o WHERE o.id IN(SELECT p.production_order_id FROM public.production_pieces p WHERE p.pcp_import_batch_id=b.id
       AND private.ws_matches_in_sector(p_sector,'production_pieces',to_jsonb(p)))
       AND private.ws_matches_in_sector(p_sector,'production_orders',to_jsonb(o)))) INTO source
 FROM public.promob_import_batches b WHERE b.id=p_batch;
 RETURN source;
END $f$;
CREATE FUNCTION public.get_pcp_v3_source(p_sector_id uuid,p_batch_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_source(p_sector_id,p_batch_id);
$f$;

CREATE FUNCTION private.pcp_load(p_sector uuid,p_plan uuid,p_revision uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE plan private.pcp_plans; revision private.pcp_plan_revisions; source jsonb; BEGIN
 PERFORM private.pcp_assert(p_sector,'view');
 SELECT * INTO plan FROM private.pcp_plans WHERE id=p_plan AND sector_id=p_sector;
 IF NOT FOUND THEN RAISE EXCEPTION 'PCP_PLAN_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 source:=private.pcp_source(p_sector,plan.source_batch_id);
 SELECT * INTO revision FROM private.pcp_plan_revisions WHERE plan_id=plan.id
   AND (p_revision IS NULL OR id=p_revision) ORDER BY (status='draft') DESC,number DESC LIMIT 1;
 IF NOT FOUND THEN RAISE EXCEPTION 'PCP_REVISION_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 RETURN jsonb_build_object('plan',to_jsonb(plan),'revision',to_jsonb(revision),'source',source,
   'revisions',(SELECT jsonb_agg(jsonb_build_object('id',id,'number',number,'status',status) ORDER BY number DESC)
     FROM private.pcp_plan_revisions WHERE plan_id=plan.id));
END $f$;
CREATE FUNCTION public.get_pcp_v3_plan(p_sector_id uuid,p_plan_id uuid,p_revision_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_load(p_sector_id,p_plan_id,p_revision_id);
$f$;

CREATE FUNCTION private.pcp_validate_tasks(p_sector uuid,p_batch uuid,p_tasks jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE task jsonb; machine public.production_machines; stage text; q numeric; BEGIN
 IF jsonb_typeof(p_tasks) IS DISTINCT FROM 'array' OR jsonb_array_length(p_tasks)>500 THEN RAISE EXCEPTION 'PCP_INVALID_TASKS'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_tasks) t GROUP BY t->>'id' HAVING count(*)>1) THEN RAISE EXCEPTION 'PCP_DUPLICATE_TASK'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_tasks) t GROUP BY t->>'orderId',t->>'stage' HAVING count(DISTINCT t->>'unit')>1) THEN RAISE EXCEPTION 'PCP_MIXED_OPERATION_UNITS'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_tasks) t GROUP BY t->>'date',t->>'machineId',t->>'shift',t->>'sequence' HAVING count(*)>1) THEN RAISE EXCEPTION 'PCP_DUPLICATE_SEQUENCE'; END IF;
 FOR task IN SELECT * FROM jsonb_array_elements(p_tasks) LOOP
   IF nullif(task->>'id','') IS NULL OR nullif(task->>'date','') IS NULL
     OR nullif(task->>'orderId','') IS NULL OR nullif(task->>'machineId','') IS NULL
     OR nullif(task->>'stage','') IS NULL OR nullif(task->>'unit','') IS NULL
     OR nullif(task->>'shift','') IS NULL THEN RAISE EXCEPTION 'PCP_INVALID_TASK_IDENTITY'; END IF;
   PERFORM (task->>'id')::uuid,(task->>'date')::date;
   q:=(task->>'quantity')::numeric; stage:=task->>'stage';
   IF q IS NULL OR q<=0 OR q::text IN ('NaN','Infinity','-Infinity') OR q<>round(q,3)
     OR task->>'unit' NOT IN ('pieces','meters','sheets','covers')
     OR task->>'unit'<>'meters' AND q<>trunc(q)
     OR coalesce((task->>'sequence')::integer,0)<1
     OR coalesce((task->>'priority')::integer,0) NOT BETWEEN 1 AND 10
     OR task->>'shift' NOT IN ('1º Turno','2º Turno','3º Turno')
     OR stage NOT IN ('cut','edge','drill','cnc','joinery','separation','packaging','shipping')
     OR coalesce(task->>'snapshot_token','')='' THEN RAISE EXCEPTION 'PCP_INVALID_QUANTITY_OR_SEQUENCE'; END IF;
   SELECT * INTO machine FROM public.production_machines m WHERE id=(task->>'machineId')::uuid AND active
     AND private.ws_matches_in_sector(p_sector,'production_machines',to_jsonb(m));
   IF NOT FOUND OR public.canonical_production_stage_name(machine.cell_name) IS DISTINCT FROM stage
     OR machine.metric_unit IS DISTINCT FROM task->>'unit'
     OR cardinality(coalesce(machine.shifts,'{}'))>0 AND NOT (task->>'shift'=ANY(machine.shifts)) THEN
     RAISE EXCEPTION 'PCP_MACHINE_UNIT_OR_SHIFT_NOT_ALLOWED';
   END IF;
   IF NOT EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.pcp_import_batch_id=p_batch
     AND p.production_order_id=(task->>'orderId')::uuid AND private.ws_matches_in_sector(p_sector,'production_pieces',to_jsonb(p))) THEN
     RAISE EXCEPTION 'PCP_ORDER_SOURCE_MISMATCH' USING errcode='42501';
   END IF;
 END LOOP;
END $f$;

CREATE FUNCTION private.pcp_conflicts(p_sector uuid,p_plan uuid,p_tasks jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE source uuid; group_row record; balance record; issues jsonb:='[]'; BEGIN
 SELECT source_batch_id INTO source FROM private.pcp_plans WHERE id=p_plan AND sector_id=p_sector;
 PERFORM private.pcp_validate_tasks(p_sector,source,p_tasks);
 FOR group_row IN SELECT (t->>'orderId')::uuid order_id,t->>'stage' stage,t->>'unit' unit,
   sum((t->>'quantity')::numeric) quantity,array_agg(DISTINCT t->>'snapshot_token') tokens
   FROM jsonb_array_elements(p_tasks) t GROUP BY 1,2,3 LOOP
   SELECT * INTO balance FROM private.pcp_balance(p_sector,source,group_row.stage,group_row.unit,p_plan) b WHERE b.order_id=group_row.order_id;
   IF NOT FOUND OR balance.unit_unavailable OR balance.available<group_row.quantity
     OR cardinality(group_row.tokens)<>1 OR group_row.tokens[1] IS DISTINCT FROM balance.snapshot_token THEN
     issues:=issues||jsonb_build_array(jsonb_build_object('order_id',group_row.order_id,'stage',group_row.stage,
       'unit',group_row.unit,'requested',group_row.quantity,'available',balance.available,'snapshot_token',balance.snapshot_token,
       'code',CASE WHEN balance.unit_unavailable THEN 'UNIT_DATA_UNAVAILABLE'
         WHEN group_row.tokens[1] IS DISTINCT FROM balance.snapshot_token THEN 'SOURCE_CHANGED' ELSE 'INSUFFICIENT_BALANCE' END));
   END IF;
 END LOOP;
 RETURN issues;
END $f$;

-- One sector lock serializes competing PCP publications only. Piece row locks
-- coordinate with the existing decision transaction; no collection trigger
-- or global lock is introduced. Lock timeout leaves the previous revision valid.
CREATE FUNCTION private.pcp_mutate(p_sector uuid,p_action text,p_plan uuid,p_batch uuid,p_revision uuid,
 p_expected integer,p_request uuid,p_tasks jsonb DEFAULT '[]',p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog SET lock_timeout='2s' SET statement_timeout='20s' AS $f$
DECLARE plan private.pcp_plans; revision private.pcp_plan_revisions; old private.pcp_plan_audit;
  fingerprint text; result jsonb; issues jsonb; task jsonb; operation record; needed numeric; take numeric;
  current_balance record; original_status text; BEGIN
 PERFORM private.pcp_assert(p_sector,CASE WHEN p_action IN ('publish','cancel') THEN 'publish' ELSE 'edit' END,p_batch);
 IF p_action NOT IN ('save','fork','publish','cancel') OR p_request IS NULL THEN RAISE EXCEPTION 'PCP_INVALID_REQUEST'; END IF;
 fingerprint:=md5(jsonb_build_array(p_action,p_plan,p_batch,p_revision,p_expected,p_tasks,p_reason)::text);
 PERFORM pg_advisory_xact_lock(hashtextextended('pcp-v3:'||p_sector::text,0));
 SELECT * INTO old FROM private.pcp_plan_audit WHERE sector_id=p_sector AND actor_id=auth.uid() AND action=p_action AND request_id=p_request;
 IF FOUND THEN
   IF old.fingerprint<>fingerprint THEN RAISE EXCEPTION 'PCP_IDEMPOTENCY_MISMATCH'; END IF;
   RETURN old.result;
 END IF;
 IF p_plan IS NULL THEN
   IF p_action<>'save' OR p_batch IS NULL OR coalesce(p_expected,0)<>0 THEN RAISE EXCEPTION 'PCP_INVALID_NEW_PLAN'; END IF;
   SELECT status INTO original_status FROM public.promob_import_batches WHERE id=p_batch;
   IF original_status NOT IN ('imported','completed','processed') THEN RAISE EXCEPTION 'PCP_SOURCE_NOT_FINALIZED'; END IF;
   INSERT INTO private.pcp_plans(sector_id,source_batch_id,created_by) VALUES(p_sector,p_batch,auth.uid()) RETURNING * INTO plan;
   INSERT INTO private.pcp_plan_revisions(plan_id,sector_id,number,created_by) VALUES(plan.id,p_sector,1,auth.uid()) RETURNING * INTO revision;
 ELSE
   SELECT * INTO plan FROM private.pcp_plans WHERE id=p_plan AND sector_id=p_sector FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'PCP_PLAN_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
   PERFORM private.pcp_assert(p_sector,CASE WHEN p_action IN ('publish','cancel') THEN 'publish' ELSE 'edit' END,plan.source_batch_id);
   IF plan.version IS DISTINCT FROM p_expected THEN RAISE EXCEPTION 'PCP_STALE_VERSION' USING errcode='40001'; END IF;
   SELECT * INTO revision FROM private.pcp_plan_revisions WHERE id=p_revision AND plan_id=plan.id;
   IF NOT FOUND THEN RAISE EXCEPTION 'PCP_REVISION_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 END IF;
 IF p_action='save' THEN
   IF revision.status<>'draft' THEN RAISE EXCEPTION 'PCP_IMMUTABLE_REVISION'; END IF;
   PERFORM private.pcp_validate_tasks(p_sector,plan.source_batch_id,p_tasks);
   UPDATE private.pcp_plan_revisions SET tasks=p_tasks WHERE id=revision.id RETURNING * INTO revision;
 ELSIF p_action='fork' THEN
   IF revision.status='draft' THEN RAISE EXCEPTION 'PCP_DRAFT_ALREADY_EXISTS'; END IF;
   INSERT INTO private.pcp_plan_revisions(plan_id,sector_id,number,tasks,created_by,reason)
     SELECT plan.id,p_sector,max(number)+1,revision.tasks,auth.uid(),p_reason FROM private.pcp_plan_revisions WHERE plan_id=plan.id
     RETURNING * INTO revision;
 ELSIF p_action='publish' THEN
   IF revision.status<>'draft' OR jsonb_array_length(revision.tasks)=0 THEN RAISE EXCEPTION 'PCP_NOT_PUBLISHABLE'; END IF;
   IF plan.current_revision_id IS NOT NULL AND nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'PCP_REPLACEMENT_REASON_REQUIRED'; END IF;
   SELECT status INTO original_status FROM public.promob_import_batches WHERE id=plan.source_batch_id;
   IF original_status NOT IN ('imported','completed','processed') THEN RAISE EXCEPTION 'PCP_SOURCE_NOT_FINALIZED'; END IF;
   -- Lock only pieces referenced by this draft and their replacement leaves.
   PERFORM p.id FROM public.production_pieces p WHERE p.id IN (
     SELECT root_piece_id FROM public.production_piece_accounting_for_scope(plan.source_batch_id,NULL)
     UNION SELECT effective_piece_id FROM public.production_piece_accounting_for_scope(plan.source_batch_id,NULL))
     AND (p.production_order_id::text IN(SELECT t->>'orderId' FROM jsonb_array_elements(revision.tasks) t)
       OR p.original_piece_id IS NOT NULL) ORDER BY p.id FOR SHARE;
   issues:=private.pcp_conflicts(p_sector,plan.id,revision.tasks);
   IF jsonb_array_length(issues)>0 THEN RAISE EXCEPTION 'PCP_PUBLICATION_CONFLICT' USING errcode='40001',detail=issues::text; END IF;
   FOR task IN SELECT t FROM jsonb_array_elements(revision.tasks) t ORDER BY t->>'date',t->>'machineId',t->>'shift',(t->>'sequence')::integer LOOP
     needed:=(task->>'quantity')::numeric;
     FOR operation IN
       SELECT o.*,greatest(0,o.amount-coalesce((SELECT sum(a.quantity) FROM private.pcp_plan_allocations a
         JOIN private.pcp_plans owner ON owner.current_revision_id=a.revision_id
         WHERE owner.id<>plan.id AND owner.sector_id=p_sector AND a.root_piece_id=o.root_id
           AND a.stage_code=task->>'stage' AND a.production_cycle=o.cycle AND a.unit=task->>'unit'),0)
         -coalesce((SELECT sum(a.quantity) FROM private.pcp_plan_allocations a WHERE a.revision_id=revision.id
           AND a.root_piece_id=o.root_id AND a.stage_code=task->>'stage' AND a.production_cycle=o.cycle AND a.unit=task->>'unit'),0)) free
       FROM private.pcp_operations(p_sector,plan.source_batch_id,task->>'stage',task->>'unit') o
       WHERE o.order_id=(task->>'orderId')::uuid AND NOT o.completed AND NOT o.blocked
         AND NOT EXISTS(SELECT 1 FROM private.pcp_plan_allocations a JOIN private.pcp_plans owner ON owner.current_revision_id=a.revision_id
           WHERE owner.id<>plan.id AND owner.sector_id=p_sector AND a.root_piece_id=o.root_id
             AND a.stage_code=task->>'stage' AND a.production_cycle=o.cycle AND a.unit<>task->>'unit')
       ORDER BY o.root_id
     LOOP
       take:=least(needed,operation.free);
       IF take>0 THEN
         INSERT INTO private.pcp_plan_allocations(revision_id,sector_id,task_id,root_piece_id,effective_piece_id,stage_code,production_cycle,unit,quantity)
         VALUES(revision.id,p_sector,(task->>'id')::uuid,operation.root_id,operation.effective_id,task->>'stage',operation.cycle,task->>'unit',take);
         needed:=needed-take;
       END IF;
       EXIT WHEN needed=0;
     END LOOP;
     IF needed<>0 THEN RAISE EXCEPTION 'PCP_ALLOCATION_CONFLICT' USING errcode='40001'; END IF;
   END LOOP;
   UPDATE private.pcp_plan_revisions SET status='superseded' WHERE id=plan.current_revision_id;
   UPDATE private.pcp_plan_revisions SET status='published',published_by=auth.uid(),published_at=clock_timestamp(),reason=p_reason WHERE id=revision.id RETURNING * INTO revision;
   UPDATE private.pcp_plans SET current_revision_id=revision.id WHERE id=plan.id;
 ELSIF p_action='cancel' THEN
   IF revision.status<>'published' OR plan.current_revision_id<>revision.id OR nullif(btrim(p_reason),'') IS NULL THEN RAISE EXCEPTION 'PCP_CANCELLATION_REASON_REQUIRED'; END IF;
   UPDATE private.pcp_plan_revisions SET status='cancelled',reason=p_reason WHERE id=revision.id RETURNING * INTO revision;
   UPDATE private.pcp_plans SET current_revision_id=NULL WHERE id=plan.id;
 END IF;
 UPDATE private.pcp_plans SET version=version+1,updated_at=clock_timestamp() WHERE id=plan.id RETURNING * INTO plan;
 result:=jsonb_build_object('plan_id',plan.id,'revision_id',revision.id,'version',plan.version,'number',revision.number,'status',revision.status);
 INSERT INTO private.pcp_plan_audit(sector_id,plan_id,revision_id,action,request_id,fingerprint,result,actor_id,reason)
 VALUES(p_sector,plan.id,revision.id,p_action,p_request,fingerprint,result,auth.uid(),p_reason);
 INSERT INTO public.pcp_plan_notifications(plan_id,sector_id,version) VALUES(plan.id,p_sector,plan.version)
 ON CONFLICT(plan_id) DO UPDATE SET version=excluded.version,updated_at=clock_timestamp();
 RETURN result;
END $f$;
CREATE FUNCTION public.mutate_pcp_v3_plan(p_sector_id uuid,p_action text,p_request_id uuid,
 p_plan_id uuid DEFAULT NULL,p_batch_id uuid DEFAULT NULL,p_revision_id uuid DEFAULT NULL,p_expected_version integer DEFAULT 0,
 p_tasks jsonb DEFAULT '[]',p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE sql VOLATILE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_mutate(p_sector_id,p_action,p_plan_id,p_batch_id,p_revision_id,p_expected_version,p_request_id,p_tasks,p_reason);
$f$;
CREATE FUNCTION private.pcp_validate(p_sector uuid,p_plan uuid,p_revision uuid,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $f$
DECLARE plan private.pcp_plans; tasks jsonb; BEGIN
 PERFORM private.pcp_assert(p_sector,'view');
 SELECT * INTO plan FROM private.pcp_plans WHERE id=p_plan AND sector_id=p_sector;
 IF NOT FOUND THEN RAISE EXCEPTION 'PCP_PLAN_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 PERFORM private.pcp_assert(p_sector,'view',plan.source_batch_id);
 IF plan.version<>p_expected THEN RAISE EXCEPTION 'PCP_STALE_VERSION' USING errcode='40001'; END IF;
 SELECT r.tasks INTO tasks FROM private.pcp_plan_revisions r WHERE r.id=p_revision AND r.plan_id=p_plan;
 IF NOT FOUND THEN RAISE EXCEPTION 'PCP_REVISION_NOT_ACCESSIBLE' USING errcode='42501'; END IF;
 RETURN jsonb_build_object('conflicts',private.pcp_conflicts(p_sector,p_plan,tasks));
END $f$;
CREATE FUNCTION public.get_pcp_v3_validation(p_sector_id uuid,p_plan_id uuid,p_revision_id uuid,p_expected_version integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $f$
 SELECT private.pcp_validate(p_sector_id,p_plan_id,p_revision_id,p_expected_version);
$f$;

-- Deny anonymous execution and default PUBLIC inheritance on every new function.
DO $acl$ DECLARE r record; BEGIN
 FOR r IN SELECT p.oid::regprocedure signature,n.nspname,p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
   WHERE (n.nspname='private' AND p.proname LIKE 'pcp_%')
     OR (n.nspname='public' AND p.proname IN ('get_pcp_v3_context','get_pcp_v3_source','get_pcp_v3_orders','get_pcp_v3_plan','get_pcp_v3_validation','mutate_pcp_v3_plan')) LOOP
   EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC,anon,authenticated',r.signature);
   IF r.nspname='public' OR r.proname IN ('pcp_can','pcp_notification_can','pcp_v3_context','pcp_source','pcp_orders','pcp_load','pcp_mutate','pcp_validate') THEN
     EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated',r.signature);
   END IF;
 END LOOP;
END $acl$;
NOTIFY pgrst,'reload schema';
