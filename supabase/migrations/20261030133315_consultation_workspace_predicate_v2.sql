-- Keep every public RLS policy. A point metadata proof only suppresses the
-- equivalent extra workspace predicate; any drift retains the original check.
-- This changes no actor claims, scope GUC, projection data, revision or flags.
BEGIN;
SET LOCAL search_path=pg_catalog;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $guard_existing_proof$
DECLARE p pg_catalog.pg_proc;
BEGIN
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure('private.consultation_piece_workspace_proven_v2()');
 IF FOUND AND (md5(p.prosrc)<>'e1ae6a1ee7a37ba9daacb41d5a9a1b1e' OR pg_get_userbyid(p.proowner)<>'postgres'
 OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
 OR p.prorettype<>'boolean'::regtype OR p.proretset) THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_PROOF_DRIFT'; END IF;
END $guard_existing_proof$;
CREATE OR REPLACE FUNCTION private.consultation_piece_workspace_proven_v2() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $proof$
BEGIN
 -- A caller input or cached actor never establishes this proof. Keep the real
 -- public-table RLS in force; this only avoids repeating an equivalent check.
 IF current_user<>'authenticated'
 OR NOT row_security_active('public.production_pieces'::regclass)
 OR NOT has_table_privilege(current_user,'public.production_pieces','SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_ownership_v2'),'SELECT')
 OR NOT has_table_privilege(current_user,to_regclass('private.ws_authorized_unowned_v2'),'SELECT')
 THEN RETURN false; END IF;
 IF NOT coalesce((SELECT c.relrowsecurity AND pg_get_userbyid(c.relowner)='postgres'
 FROM pg_class c WHERE c.oid='public.production_pieces'::regclass),false)
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='public.production_pieces'::regclass
 AND p.polname='workspace_selected_read' AND NOT p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[]
 AND p.polwithcheck IS NULL AND md5(pg_get_expr(p.polqual,p.polrelid))='f5b4b1199e7325c018d93965a87f993b')
 OR NOT EXISTS(SELECT 1 FROM pg_constraint c WHERE c.conrelid=to_regclass('private.ws_ownership')
 AND c.contype='p' AND NOT c.condeferrable AND c.convalidated
 AND pg_get_constraintdef(c.oid)='PRIMARY KEY (relation_name, resource_id)')
 OR EXISTS(SELECT 1 FROM (VALUES
('private.ws_authorized_ownership_v2','8efa08ac8e8859a4cfe16c69e08c3bd7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}'),
('private.ws_authorized_unowned_v2','6f3e3c496d3cd6bf1d89d2953c283bf7','{postgres=arwdDxtm/postgres,authenticated=r/postgres,service_role=r/postgres}')
 ) expected(identity,source_md5,acl) LEFT JOIN pg_class c ON c.oid=to_regclass(expected.identity)
 WHERE c.oid IS NULL OR c.relkind<>'v' OR pg_get_userbyid(c.relowner)<>'postgres'
 OR c.reloptions IS DISTINCT FROM ARRAY['security_barrier=true','security_invoker=false']::text[]
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(c.relacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR md5(pg_get_viewdef(c.oid))<>expected.source_md5)
 OR EXISTS(SELECT 1 FROM (VALUES
('private.sector_is_admin()','0ac32eb1efc30d0b4f6cac4714b6d011','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.sector_can_read(uuid)','c7d62a202e7d73cb408fe3380ceb2699','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','sql'),
('private.ws_requested_sector()','3cc1b6b86cdf27afea9b6b537fcaa0a9','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.ws_matches_in_sector(uuid,text,jsonb)','37db56c663b5bbb8fc68a82b34de25db','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}','plpgsql'),
('private.file_job_actor_v1()','79f91a370bd060122708507330cf854e','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres,authenticated=X/postgres}','sql'),
('private.file_job_sector_v1()','87274be0c766b2cb27401cfb4d547ea2','postgres',true,'s',ARRAY['search_path=pg_catalog']::text[],'{postgres=X/postgres}','sql'),
('auth.uid()','cdef18c69c4f4cbbced2eaf81e628b49','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql'),
('auth.role()','f31486fed08a7402e89d4aa71b0ad273','supabase_auth_admin',false,'s',NULL::text[],'{=X/supabase_auth_admin,supabase_auth_admin=X/supabase_auth_admin,dashboard_user=X/supabase_auth_admin}','sql')
 ) expected(identity,source_md5,owner,definer,volatility,config,acl,language)
 LEFT JOIN pg_proc p ON p.oid=to_regprocedure(expected.identity)
 LEFT JOIN pg_language l ON l.oid=p.prolang
 WHERE p.oid IS NULL OR md5(p.prosrc)<>expected.source_md5
 OR pg_get_userbyid(p.proowner)<>expected.owner OR p.prosecdef<>expected.definer
 OR p.provolatile::text<>expected.volatility OR p.proconfig IS DISTINCT FROM expected.config
 OR (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(p.proacl) x) IS DISTINCT FROM
 (SELECT array_agg(x::text ORDER BY x::text) FROM unnest(expected.acl::aclitem[]) x)
 OR l.lanname<>expected.language OR p.proisstrict OR p.proretset OR p.proleakproof
 OR p.proparallel<>'u' OR p.prosupport<>0)
 THEN RETURN false; END IF;
 BEGIN
  RETURN auth.uid() IS NOT NULL AND auth.role()='authenticated' AND private.ws_requested_sector() IS NOT NULL;
 EXCEPTION WHEN data_exception OR insufficient_privilege THEN RETURN false;
 END;
END $proof$;
REVOKE ALL ON FUNCTION private.consultation_piece_workspace_proven_v2() FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_piece_workspace_proven_v2() TO authenticated;
DO $patch_read_bodies$
DECLARE item record; proc pg_catalog.pg_proc; prior jsonb; body text; definition text;
BEGIN
 FOR item IN SELECT * FROM (VALUES
('private.consultation_feature_query_v2(text)','24bc73d53a67e98a4a67cd0da414a53e','aef5f0b9eb6a5f236dc63cdc4c2a856d','i',$body_0$
DECLARE base text:=$query$
 SELECT p.id,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity,c.is_replacement
 FROM public.production_pieces p JOIN private.consultation_piece_features_v2 c ON c.piece_id=p.id
 WHERE __SCOPE__ AND p.is_active IS TRUE
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND p.id>=coalesce($3,'00000000-0000-0000-0000-000000000000'::uuid) AND ($3 IS NULL OR p.id>$3)
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
 AND ($5 IS NULL OR private.consultation_matches_v2(c.filter_body,c.categories,c.state,c.needs_review,$5))
 ORDER BY p.id LIMIT $4
$query$; direct text; legacy text;
BEGIN
 IF p_kind='general_lot' THEN
  direct:='p.pcp_import_batch_id=$2';
  legacy:='p.pcp_import_batch_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND l.pcp_import_batch_id=$2)';
 ELSIF p_kind='lot' THEN direct:='p.lot_id=$2';
 ELSIF p_kind='order' THEN
  direct:='p.production_order_id=$2';
  legacy:='p.production_order_id IS NULL AND EXISTS(SELECT 1 FROM public.production_lots l WHERE l.id=p.lot_id AND coalesce(l.production_order_id,l.order_id)=$2)';
 ELSE RAISE EXCEPTION 'ORDER_CONSULTATION_TARGET_REQUIRED' USING errcode='22023'; END IF;
 IF legacy IS NULL THEN RETURN replace(base,'__SCOPE__',direct); END IF;
 -- Bound each disjoint branch after its filters, before merging candidates.
 -- A normal cursor click cannot sort/serialize the entire direct batch.
 RETURN 'SELECT * FROM ('||replace(base,'__SCOPE__',direct)||') direct_rows UNION ALL SELECT * FROM ('||
 replace(base,'__SCOPE__',legacy)||') legacy_rows ORDER BY 1 LIMIT $4';
END $body_0$),
('private.consultation_physical_rows_v2(text,uuid,uuid[])','8df16fd0ea5c206469a7f7d3bca62eb7','0974fd32285b397abf34976604705aba','s',$body_1$
BEGIN
 IF p_piece_ids IS NULL THEN
  RETURN QUERY EXECUTE $legacy$ SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))
 FROM public.production_pieces p LEFT JOIN public.production_lots l ON l.id=p.lot_id
 LEFT JOIN public.production_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN public.promob_import_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN public.production_lot_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$legacy$ USING p_kind,p_id,p_piece_ids;
  RETURN;
 END IF;
 RETURN QUERY EXECUTE $query$WITH selected_pieces AS MATERIALIZED (
 SELECT p.* FROM public.production_pieces p WHERE p.is_active IS TRUE
 AND ($3 IS NULL OR p.id=ANY($3))
 AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
),
selected_lots AS MATERIALIZED (
 SELECT l.* FROM public.production_lots l WHERE l.id IN(SELECT p.lot_id FROM selected_pieces p)
),
selected_orders AS MATERIALIZED (
 SELECT o.* FROM public.production_orders o WHERE o.id IN(SELECT coalesce(p.production_order_id,l.production_order_id,l.order_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_batches AS MATERIALIZED (
 SELECT b.* FROM public.promob_import_batches b WHERE b.id IN(SELECT coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id)
),
selected_items AS MATERIALIZED (
 SELECT item.* FROM public.production_lot_items item WHERE item.id IN(SELECT p.legacy_production_lot_item_id FROM selected_pieces p)
)
 SELECT p.id,jsonb_build_object('id',p.id,'traceability_code',p.traceability_code,'piece_code',p.piece_code,'machining_code',p.machining_code,'machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_source',p.machining_source,'piece_name',p.piece_name,'description',p.description,'material',p.material,'color',p.color,'length',p.length,'width',p.width,'thickness',p.thickness,'height',p.height,'quantity',p.quantity,'lot_id',p.lot_id,'production_order_id',p.production_order_id,'pcp_import_batch_id',p.pcp_import_batch_id,'is_active',p.is_active,'is_rework',p.is_rework,'is_replacement',p.is_replacement,'is_blocked',p.is_blocked,'block_reason',p.block_reason,'status',p.status,'current_stage',p.current_stage,'updated_at',p.updated_at,'route_steps',p.route_steps,'completed_steps',p.completed_steps,'manual_joinery',p.manual_joinery,'manual_joinery_reason',p.manual_joinery_reason,'requires_joinery',p.requires_joinery,'environment',p.environment,'environment_name',p.environment_name,'order_number',p.order_number,'lot_code',p.lot_code,'general_lot_code',p.general_lot_code,'customer_name',p.customer_name,'module_name',p.module_name,'grain_direction',p.grain_direction,'edge_front',p.edge_front,'edge_back',p.edge_back,'edge_left',p.edge_left,'edge_right',p.edge_right,'sequence_number',p.sequence_number,'total_in_lot',p.total_in_lot,'pcp_item',CASE WHEN item.id IS NULL THEN NULL ELSE jsonb_build_object('product_code',item.product_code) END) || jsonb_build_object(
 'machining_code',coalesce(nullif(btrim(p.machining_side_a),''),nullif(btrim(p.machining_side_b),'')),
 'environment',coalesce(nullif(p.environment_name,''),p.environment),
 'order_number',coalesce(nullif(p.order_number,''),nullif(o.order_number,''),nullif(o.order_code,''),l.order_number),
 'lot_code',coalesce(nullif(p.lot_code,''),l.lot_code),
 'general_lot_code',coalesce(nullif(p.general_lot_code,''),l.general_lot_code,b.general_lot_code),
 'customer_name',coalesce(nullif(p.customer_name,''),o.customer_name,l.customer_name),
 'pcp_import_batch_id',coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id))

 FROM selected_pieces p LEFT JOIN selected_lots l ON l.id=p.lot_id
 LEFT JOIN selected_orders o ON o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id)
 LEFT JOIN selected_batches b ON b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id)
 LEFT JOIN selected_items item ON item.id=p.legacy_production_lot_item_id
 WHERE p.is_active IS TRUE AND ($3 IS NULL OR p.id=ANY($3)) AND private.consultation_fold_v2(btrim(p.status)) NOT IN('cancelled','canceled','cancelado','cancelada','replaced','substituido','substituida')
 AND CASE $1 WHEN 'general_lot' THEN p.pcp_import_batch_id=$2 OR p.pcp_import_batch_id IS NULL AND l.pcp_import_batch_id=$2
 WHEN 'lot' THEN p.lot_id=$2 WHEN 'order' THEN p.production_order_id=$2 OR p.production_order_id IS NULL AND coalesce(l.production_order_id,l.order_id)=$2 ELSE false END
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))
$query$ USING p_kind,p_id,p_piece_ids;
END
$body_1$)
 ) changes(identity,before_md5,after_md5,volatility,body) LOOP
  SELECT * INTO STRICT proc FROM pg_proc WHERE oid=to_regprocedure(item.identity);
  IF pg_get_userbyid(proc.proowner)<>'postgres' OR proc.prosecdef OR proc.provolatile::text<>item.volatility
  OR proc.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}'
  OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
  OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql') THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_METADATA_DRIFT: %',item.identity; END IF;
  IF md5(proc.prosrc)=item.after_md5 THEN CONTINUE; END IF;
  IF md5(proc.prosrc)<>item.before_md5 OR md5(item.body)<>item.after_md5 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_SOURCE_DRIFT: %',item.identity; END IF;
  prior:=to_jsonb(proc)-'prosrc';definition:=pg_get_functiondef(proc.oid);
  IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_DEFINITION_DRIFT'; END IF;
  EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||item.body||'$function$');
  IF (SELECT md5(p.prosrc)<>item.after_md5 OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM prior FROM pg_proc p WHERE p.oid=proc.oid)
  THEN RAISE EXCEPTION 'CONSULTATION_WORKSPACE_VERIFICATION_FAILED: %',item.identity; END IF;
 END LOOP;
END $patch_read_bodies$;
DO $patch_private_policy$
DECLARE prior jsonb; actual text;
BEGIN
 SELECT to_jsonb(p)-'polqual',md5(pg_get_expr(p.polqual,p.polrelid)) INTO STRICT prior,actual
 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2';
 IF actual NOT IN('387f9ea2abb13ca07ea126e9539ada00','a878991b4d737d45afd4562e41734dae')
 OR NOT EXISTS(SELECT 1 FROM pg_policy p WHERE p.polrelid='private.consultation_piece_features_v2'::regclass
 AND p.polname='consultation_feature_read_v2' AND p.polpermissive AND p.polcmd='r'
 AND p.polroles=ARRAY[(SELECT oid FROM pg_roles WHERE rolname='authenticated')]::oid[] AND p.polwithcheck IS NULL)
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_DRIFT'; END IF;
 IF actual='a878991b4d737d45afd4562e41734dae' THEN RETURN; END IF;
 ALTER POLICY consultation_feature_read_v2 ON private.consultation_piece_features_v2
 USING((SELECT public.can_view_order_consultation()) AND EXISTS(
 SELECT 1 FROM public.production_pieces p WHERE p.id=piece_id
 AND ((SELECT private.consultation_piece_workspace_proven_v2()) OR private.ws_matches_in_sector((SELECT private.ws_requested_sector()),'production_pieces',to_jsonb(p)))));
 IF (SELECT md5(pg_get_expr(p.polqual,p.polrelid))<>'a878991b4d737d45afd4562e41734dae'
 OR (to_jsonb(p)-'polqual') IS DISTINCT FROM prior FROM pg_policy p
 WHERE p.polrelid='private.consultation_piece_features_v2'::regclass AND p.polname='consultation_feature_read_v2')
 THEN RAISE EXCEPTION 'CONSULTATION_FEATURE_POLICY_VERIFICATION_FAILED'; END IF;
END $patch_private_policy$;
COMMIT;
