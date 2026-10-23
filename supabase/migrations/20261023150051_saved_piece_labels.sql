-- Reference-only personal/shared label inbox; never an access grant or print claim.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL search_path=pg_catalog;
DO $preflight$
DECLARE relation_name text; observed jsonb; expected_hashes jsonb:=$saved_label_hashes${"private.saved_piece_labels_v1":"b01ce0f3cba2819b9c5e22b3cfff6455","private.saved_piece_label_recipients_v1":"025945f417e0bfefaebd4bfc9c144f3b"}$saved_label_hashes$::jsonb;
BEGIN
IF md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure)) IS DISTINCT FROM '81747225a5165a66104b9216bb07a6b5'
 OR md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure)) IS DISTINCT FROM 'f536a58c3268f186082c00e9173f7930'
 OR md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure)) IS DISTINCT FROM 'baddc672517c00eacdc9c56a76ba7582' THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_AUTH_SOURCE_DRIFT'; END IF;
IF to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer)') IS NOT NULL THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_UNEXPECTED_LEGACY_OVERLOAD'; END IF;
FOR relation_name IN SELECT jsonb_object_keys(expected_hashes) LOOP
 IF to_regclass(relation_name) IS NOT NULL THEN
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
 'acl',(SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,'privilege',a.privilege_type,'grantable',a.is_grantable) ORDER BY a.grantee::regrole::text,a.privilege_type) FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a),
 'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid),
  'acl',(SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END,'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee::regrole::text,x.privilege_type) FROM aclexplode(a.attacl) x)) ORDER BY a.attnum)
 FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'triggers',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',t.tgname,'definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) ORDER BY t.tgname),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
 'constraints',(SELECT jsonb_agg(jsonb_build_object('name',k.conname,'type',k.contype,'definition',pg_get_constraintdef(k.oid),'valid',k.convalidated) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),
 'indexes',(SELECT jsonb_agg(jsonb_build_object('name',i.relname,'definition',pg_get_indexdef(i.oid),'valid',x.indisvalid,'ready',x.indisready) ORDER BY i.relname) FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,'roles',(SELECT jsonb_agg(r.oid::regrole::text ORDER BY r.oid::regrole::text) FROM unnest(p.polroles) r(oid)),
 'qual',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid))
 FROM pg_class c WHERE c.oid=to_regclass(relation_name) INTO observed;
 IF observed IS NULL OR md5(observed::text) IS DISTINCT FROM expected_hashes->>relation_name THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_RELATION_DRIFT'; END IF;
 END IF; END LOOP;
IF to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])') IS NOT NULL THEN IF NOT coalesce((SELECT md5(prosrc)='04bd67efc67af0d3f41bed4e0a0b55be' AND proowner='postgres'::regrole AND prosecdef=false AND provolatile='v' AND proparallel='u' AND proisstrict=false AND proretset=false
 AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND prokind='f' AND pg_get_function_result(oid)='jsonb' AND pg_get_function_arguments(oid)='p_action text, p_piece_ids uuid[] DEFAULT ''{}''::uuid[], p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_recipient_ids uuid[] DEFAULT ''{}''::uuid[]'
 FROM pg_proc WHERE oid=to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])')),false)
 OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])') AND(a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
 OR NOT coalesce(has_function_privilege('authenticated',to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])'),'EXECUTE'),false) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_FUNCTION_DRIFT'; END IF; END IF;
IF to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)') IS NOT NULL THEN IF NOT coalesce((SELECT md5(prosrc)='42694dd8c03f330662d241c48696e23c' AND proowner='postgres'::regrole AND prosecdef=true AND provolatile='s' AND proparallel='u' AND proisstrict=false AND proretset=true
 AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND prokind='f' AND pg_get_function_result(oid)='TABLE(id uuid, name text)' AND pg_get_function_arguments(oid)='p_sector uuid, p_ids uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 51, p_offset integer DEFAULT 0'
 FROM pg_proc WHERE oid=to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)')),false)
 OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)') AND(a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
 OR NOT coalesce(has_function_privilege('authenticated',to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)'),'EXECUTE'),false) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_FUNCTION_DRIFT'; END IF; END IF;
IF num_nonnulls(to_regclass('private.saved_piece_labels_v1'),to_regclass('private.saved_piece_label_recipients_v1'),to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])'),to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)')) NOT IN(0,4) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_PARTIAL_INSTALLATION'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION private.saved_piece_label_people_v1(p_sector uuid,p_ids uuid[] DEFAULT NULL,p_limit integer DEFAULT 51,p_offset integer DEFAULT 0)
RETURNS TABLE(id uuid,name text) LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog
AS $people$
DECLARE sql_role text:=coalesce(current_setting('role',true),'none'); selected uuid;
BEGIN
 -- SQL SET ROLE/session_user is authoritative, unlike a user-provided JWT role
 -- string. auth.uid and the existing workspace helper still validate the actor.
 IF NOT(sql_role='authenticated' OR (sql_role IN('none','') AND session_user='authenticated'))
  OR NOT has_function_privilege('authenticated','public.can_view_order_consultation()','EXECUTE')
  OR NOT has_function_privilege('authenticated','private.ws_requested_sector()','EXECUTE')
  OR NOT has_table_privilege('authenticated','public.profiles','SELECT')
  OR auth.role() IS DISTINCT FROM 'authenticated' OR public.can_view_order_consultation() IS DISTINCT FROM true OR auth.uid() IS NULL THEN
  RAISE EXCEPTION 'SAVED_PIECE_LABELS_DIRECTORY_DENIED' USING ERRCODE='42501';
 END IF;
 IF md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure)) IS DISTINCT FROM '81747225a5165a66104b9216bb07a6b5'
  OR md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure)) IS DISTINCT FROM 'f536a58c3268f186082c00e9173f7930'
  OR md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure)) IS DISTINCT FROM 'baddc672517c00eacdc9c56a76ba7582' THEN
  RAISE EXCEPTION 'SAVED_PIECE_LABELS_DIRECTORY_SOURCE_DRIFT';
 END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL OR p_sector IS DISTINCT FROM selected THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_DIRECTORY_SCOPE' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 51 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000
  OR (p_ids IS NOT NULL AND (cardinality(p_ids)>50 OR coalesce(array_ndims(p_ids),1)<>1 OR array_position(p_ids,NULL) IS NOT NULL)) THEN
  RAISE EXCEPTION 'SAVED_PIECE_LABELS_DIRECTORY_INPUT' USING ERRCODE='22023';
 END IF;
 -- This is the current can_view_order_consultation expression for each target,
 -- plus the same active-admin / active-sector membership used by ws_requested.
 -- No piece, lot, customer, email or production data is read by this helper.
 RETURN QUERY SELECT p.id,coalesce(nullif(left(regexp_replace(btrim(p.name),'[[:cntrl:]]','','g'),160),''),'Usuário sem nome')
 FROM public.profiles p
 WHERE p.active IS TRUE AND (p.role='admin' OR coalesce(p.permissions->'view_order_consultation',p.permissions->'view_traceability','false'::jsonb)='true'::jsonb)
  AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp JOIN public.sectors s ON s.id=sp.sector_id AND s.active
   WHERE sp.profile_id=p.id AND s.id=selected))
  AND (CASE WHEN p_ids IS NULL THEN p.id<>auth.uid() ELSE p.id=ANY(p_ids) END)
 ORDER BY lower(coalesce(nullif(left(regexp_replace(btrim(p.name),'[[:cntrl:]]','','g'),160),''),'Usuário sem nome')),p.id LIMIT p_limit OFFSET p_offset;
END;
$people$;
REVOKE ALL ON FUNCTION private.saved_piece_label_people_v1(uuid,uuid[],integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.saved_piece_label_people_v1(uuid,uuid[],integer,integer) TO authenticated;

CREATE TABLE IF NOT EXISTS private.saved_piece_labels_v1(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 actor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
 piece_id uuid NOT NULL REFERENCES public.production_pieces(id) ON DELETE CASCADE,
 format text NOT NULL DEFAULT '105x90' CHECK(format='105x90'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 removed_at timestamptz,
 CONSTRAINT saved_piece_labels_v1_actor_sector_piece_key UNIQUE(actor_id,sector_id,piece_id)
);
CREATE INDEX IF NOT EXISTS saved_piece_labels_v1_active_page ON private.saved_piece_labels_v1(actor_id,sector_id,saved_at DESC,id DESC) WHERE removed_at IS NULL;
ALTER TABLE private.saved_piece_labels_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.saved_piece_labels_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.saved_piece_labels_v1 TO authenticated;
GRANT INSERT(actor_id,sector_id,piece_id),UPDATE(saved_at,removed_at) ON private.saved_piece_labels_v1 TO authenticated;
DO $identity$ BEGIN IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='private.saved_piece_labels_v1'::regclass AND conname='saved_piece_labels_v1_shared_identity') THEN ALTER TABLE private.saved_piece_labels_v1 ADD CONSTRAINT saved_piece_labels_v1_shared_identity UNIQUE(id,actor_id,sector_id,piece_id); END IF; END $identity$;
CREATE TABLE IF NOT EXISTS private.saved_piece_label_recipients_v1(
 label_id uuid NOT NULL,owner_id uuid NOT NULL,sector_id uuid NOT NULL,piece_id uuid NOT NULL,
 recipient_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),removed_at timestamptz,
 PRIMARY KEY(label_id,recipient_id),CHECK(owner_id<>recipient_id),
 FOREIGN KEY(label_id,owner_id,sector_id,piece_id) REFERENCES private.saved_piece_labels_v1(id,actor_id,sector_id,piece_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS saved_piece_label_recipients_v1_inbox ON private.saved_piece_label_recipients_v1(recipient_id,sector_id,saved_at DESC,label_id) WHERE removed_at IS NULL;
ALTER TABLE private.saved_piece_label_recipients_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.saved_piece_label_recipients_v1 FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON private.saved_piece_label_recipients_v1 TO authenticated;
GRANT INSERT(label_id,owner_id,sector_id,piece_id,recipient_id),UPDATE(saved_at,removed_at) ON private.saved_piece_label_recipients_v1 TO authenticated;

DO $policies$ BEGIN
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_labels_v1'::regclass AND polname='saved_labels_own_select') THEN CREATE POLICY saved_labels_own_select ON private.saved_piece_labels_v1 FOR SELECT TO authenticated
 USING((SELECT auth.role())='authenticated' AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()) AND
  (actor_id=(SELECT auth.uid()) OR EXISTS(SELECT 1 FROM private.saved_piece_label_recipients_v1 r
   WHERE r.label_id=saved_piece_labels_v1.id AND r.recipient_id=(SELECT auth.uid()) AND r.removed_at IS NULL)));
 END IF;
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_labels_v1'::regclass AND polname='saved_labels_own_insert') THEN CREATE POLICY saved_labels_own_insert ON private.saved_piece_labels_v1 FOR INSERT TO authenticated
 WITH CHECK((SELECT auth.role())='authenticated' AND actor_id=(SELECT auth.uid()) AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation())
  AND EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.id=saved_piece_labels_v1.piece_id AND p.is_replacement IS NOT TRUE));
 END IF;
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_labels_v1'::regclass AND polname='saved_labels_own_update') THEN CREATE POLICY saved_labels_own_update ON private.saved_piece_labels_v1 FOR UPDATE TO authenticated
 USING((SELECT auth.role())='authenticated' AND actor_id=(SELECT auth.uid()) AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()))
 WITH CHECK((SELECT auth.role())='authenticated' AND actor_id=(SELECT auth.uid()) AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()));
 END IF;
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_label_recipients_v1'::regclass AND polname='saved_label_recipients_select') THEN CREATE POLICY saved_label_recipients_select ON private.saved_piece_label_recipients_v1 FOR SELECT TO authenticated
 USING((SELECT auth.role())='authenticated' AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()) AND
  (owner_id=(SELECT auth.uid()) OR (recipient_id=(SELECT auth.uid()) AND EXISTS(SELECT 1 FROM private.saved_piece_label_people_v1(sector_id,ARRAY[owner_id],1,0) p WHERE p.id=owner_id))));
 END IF;
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_label_recipients_v1'::regclass AND polname='saved_label_recipients_insert') THEN CREATE POLICY saved_label_recipients_insert ON private.saved_piece_label_recipients_v1 FOR INSERT TO authenticated
 WITH CHECK((SELECT auth.role())='authenticated' AND owner_id=(SELECT auth.uid()) AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation())
  AND EXISTS(SELECT 1 FROM private.saved_piece_label_people_v1(sector_id,ARRAY[recipient_id],1,0) p WHERE p.id=recipient_id)
  AND EXISTS(SELECT 1 FROM public.production_pieces p WHERE p.id=saved_piece_label_recipients_v1.piece_id AND p.is_replacement IS NOT TRUE));
 END IF;
IF NOT EXISTS(SELECT 1 FROM pg_policy WHERE polrelid='private.saved_piece_label_recipients_v1'::regclass AND polname='saved_label_recipients_update') THEN CREATE POLICY saved_label_recipients_update ON private.saved_piece_label_recipients_v1 FOR UPDATE TO authenticated
 USING((SELECT auth.role())='authenticated' AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()) AND (owner_id=(SELECT auth.uid()) OR recipient_id=(SELECT auth.uid())))
 WITH CHECK((SELECT auth.role())='authenticated' AND sector_id=(SELECT private.ws_requested_sector()) AND (SELECT public.can_view_order_consultation()) AND
  (recipient_id=(SELECT auth.uid()) OR (owner_id=(SELECT auth.uid()) AND removed_at IS NULL
   AND EXISTS(SELECT 1 FROM private.saved_piece_label_people_v1(sector_id,ARRAY[recipient_id],1,0) p WHERE p.id=recipient_id))));
 END IF;
END $policies$;
CREATE OR REPLACE FUNCTION public.saved_piece_labels_v1(
 p_action text,p_piece_ids uuid[] DEFAULT '{}'::uuid[],p_limit integer DEFAULT 50,p_offset integer DEFAULT 0,p_recipient_ids uuid[] DEFAULT '{}'::uuid[])
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path=pg_catalog
AS $function$
DECLARE
 actor uuid; selected uuid; keys uuid[]; visible_ids uuid[]; result jsonb;
 saved integer:=0; removed integer:=0; shared integer:=0; targets uuid[]; eligible_targets uuid[]; removed_own uuid[]; removed_received uuid[];
BEGIN
 IF current_user IS DISTINCT FROM 'authenticated' OR auth.role() IS DISTINCT FROM 'authenticated' OR public.can_view_order_consultation() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'SAVED_PIECE_LABELS_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 actor:=auth.uid(); selected:=private.ws_requested_sector();
 IF actor IS NULL OR selected IS NULL THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_SCOPE_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_action IS NULL OR p_action NOT IN('save','list','remove','recipients') OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 50
  OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 10000 OR p_piece_ids IS NULL
  OR cardinality(p_piece_ids)>200 OR coalesce(array_ndims(p_piece_ids),1)<>1
  OR array_position(p_piece_ids,NULL) IS NOT NULL
  OR (p_action IN('list','recipients') AND cardinality(p_piece_ids)<>0)
  OR (p_action IN('save','remove') AND cardinality(p_piece_ids)=0)
  OR p_recipient_ids IS NULL OR cardinality(p_recipient_ids)>20 OR coalesce(array_ndims(p_recipient_ids),1)<>1 OR array_position(p_recipient_ids,NULL) IS NOT NULL
  OR (p_action<>'save' AND cardinality(p_recipient_ids)<>0) THEN
  RAISE EXCEPTION 'SAVED_PIECE_LABELS_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 keys:=ARRAY(SELECT DISTINCT key FROM unnest(p_piece_ids) key ORDER BY key);
 targets:=ARRAY(SELECT DISTINCT target FROM unnest(p_recipient_ids) target WHERE target<>actor ORDER BY target);
 IF p_action='recipients' THEN
  WITH people AS MATERIALIZED(SELECT * FROM private.saved_piece_label_people_v1(selected,NULL,p_limit+1,p_offset)),
   page AS(SELECT p.* FROM people p ORDER BY lower(p.name),p.id LIMIT p_limit)
  SELECT jsonb_build_object('sector_id',selected,'format',jsonb_build_object('width_mm',105,'height_mm',90),
   'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY lower(p.name),p.id) FROM page p),'[]'::jsonb),'has_more',(SELECT count(*)>p_limit FROM people),
   'saved_count',0,'removed_count',0,'shared_count',0) INTO result;
  RETURN result;
 END IF;
 IF cardinality(keys)*cardinality(targets)>200 THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_SHARE_REQUEST_TOO_LARGE' USING ERRCODE='22023'; END IF;
 IF p_action='save' THEN
  eligible_targets:=ARRAY(SELECT p.id FROM private.saved_piece_label_people_v1(selected,targets,20,0) p ORDER BY p.id);
  IF eligible_targets IS DISTINCT FROM targets THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_RECIPIENT_NOT_AVAILABLE' USING ERRCODE='42501'; END IF;
  -- Original public RLS and caller SELECT grants are authoritative. Validate
  -- the entire bounded request before writing, never partially save it.
  SELECT array_agg(p.id ORDER BY p.id) INTO visible_ids FROM public.production_pieces p
   WHERE p.id=ANY(keys) AND p.is_replacement IS NOT TRUE;
  IF visible_ids IS DISTINCT FROM keys THEN
   RAISE EXCEPTION 'SAVED_PIECE_LABELS_PIECE_NOT_AVAILABLE' USING ERRCODE='42501';
  END IF;
  INSERT INTO private.saved_piece_labels_v1(actor_id,sector_id,piece_id)
   SELECT actor,selected,key FROM unnest(keys) key
   ON CONFLICT(actor_id,sector_id,piece_id) DO UPDATE
    SET removed_at=NULL,saved_at=clock_timestamp()
    WHERE saved_piece_labels_v1.removed_at IS NOT NULL;
  INSERT INTO private.saved_piece_label_recipients_v1(label_id,owner_id,sector_id,piece_id,recipient_id)
   SELECT q.id,q.actor_id,q.sector_id,q.piece_id,target FROM private.saved_piece_labels_v1 q CROSS JOIN unnest(targets) target
   WHERE q.actor_id=actor AND q.sector_id=selected AND q.piece_id=ANY(keys)
   ON CONFLICT(label_id,recipient_id) DO UPDATE SET removed_at=NULL,saved_at=clock_timestamp()
    WHERE saved_piece_label_recipients_v1.removed_at IS NOT NULL;
  saved:=cardinality(keys); shared:=cardinality(keys)*cardinality(targets);
 ELSIF p_action='remove' THEN
  -- Removing an own reference remains possible after piece visibility changes;
  -- it returns no piece metadata and cannot mutate another actor/sector row.
  WITH changed AS(UPDATE private.saved_piece_labels_v1 q SET removed_at=clock_timestamp()
   WHERE q.actor_id=actor AND q.sector_id=selected AND q.piece_id=ANY(keys) AND q.removed_at IS NULL RETURNING q.piece_id)
  SELECT array_agg(c.piece_id) INTO removed_own FROM changed c;
  WITH changed AS(UPDATE private.saved_piece_label_recipients_v1 q SET removed_at=clock_timestamp()
   WHERE q.recipient_id=actor AND q.sector_id=selected AND q.piece_id=ANY(keys) AND q.removed_at IS NULL RETURNING q.piece_id)
  SELECT array_agg(c.piece_id) INTO removed_received FROM changed c;
  SELECT count(DISTINCT key)::integer INTO removed FROM unnest(coalesce(removed_own,'{}')||coalesce(removed_received,'{}')) key;
 END IF;
 WITH inbox_refs AS MATERIALIZED(
  SELECT q.id,q.piece_id,q.created_at,q.saved_at,q.format,q.actor_id AS owner_id,true AS is_owner
  FROM private.saved_piece_labels_v1 q WHERE q.actor_id=actor AND q.sector_id=selected AND q.removed_at IS NULL
   AND p_action<>'remove' AND (p_action='list' OR q.piece_id=ANY(keys))
  UNION ALL
  SELECT q.id,r.piece_id,r.created_at,r.saved_at,q.format,r.owner_id,false
  FROM private.saved_piece_label_recipients_v1 r JOIN private.saved_piece_labels_v1 q ON q.id=r.label_id
  WHERE r.recipient_id=actor AND r.sector_id=selected AND r.removed_at IS NULL
   AND p_action='list'
 ), chosen AS MATERIALIZED(SELECT DISTINCT ON(r.piece_id) r.* FROM inbox_refs r ORDER BY r.piece_id,r.is_owner DESC,r.saved_at DESC,r.id DESC),
 eligible AS MATERIALIZED (
  SELECT q.id,q.piece_id,q.created_at,q.saved_at,q.format,q.owner_id,q.is_owner,p.piece_uid,p.traceability_code,p.piece_name,
   p.lot_id,p.production_order_id,p.pcp_import_batch_id,p.order_number,p.general_lot_code,p.customer_name,p.status,p.is_replacement
  FROM chosen q
  JOIN LATERAL(SELECT p.piece_uid,p.traceability_code,p.piece_name,p.lot_id,p.production_order_id,p.pcp_import_batch_id,
   p.order_number,p.general_lot_code,p.customer_name,p.status,p.is_replacement FROM public.production_pieces p
   WHERE p.id=q.piece_id AND p.is_replacement IS NOT TRUE OFFSET 0) p ON true
  ORDER BY q.saved_at DESC,q.id DESC LIMIT p_limit+1 OFFSET p_offset
 ), page AS MATERIALIZED(SELECT * FROM eligible ORDER BY saved_at DESC,id DESC LIMIT p_limit),
 people AS MATERIALIZED(SELECT * FROM private.saved_piece_label_people_v1(selected,ARRAY(SELECT DISTINCT p.owner_id FROM page p),50,0)),
 contextual AS (
  SELECT p.id,p.piece_id,p.created_at,p.saved_at,p.format,p.piece_uid,p.traceability_code,p.piece_name,p.lot_id,
   coalesce(p.production_order_id,l.production_order_id,l.order_id) AS production_order_id,
   coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) AS pcp_import_batch_id,
   coalesce(nullif(p.order_number,''),o.order_number,o.order_code,l.order_number) AS order_number,
   coalesce(nullif(p.general_lot_code,''),b.general_lot_code,l.general_lot_code) AS general_lot_code,
   coalesce(nullif(p.customer_name,''),o.customer_name,o.customer_trade_name,o.customer_legal_name,l.customer_name) AS customer_name,
   p.status,p.is_replacement,p.is_owner,NOT p.is_owner AS is_shared,
   jsonb_build_object('id',p.owner_id,'name',coalesce(person.name,'Usuário indisponível')) AS owner,
   CASE WHEN p.is_owner THEN NULL ELSE jsonb_build_object('id',p.owner_id,'name',coalesce(person.name,'Usuário indisponível')) END AS shared_by,
   CASE WHEN p.is_owner THEN NULL ELSE coalesce(person.name,'Usuário indisponível') END AS shared_by_name
  FROM page p LEFT JOIN people person ON person.id=p.owner_id
  LEFT JOIN LATERAL(SELECT l.production_order_id,l.order_id,l.pcp_import_batch_id,l.order_number,l.general_lot_code,l.customer_name
   FROM public.production_lots l WHERE l.id=p.lot_id OFFSET 0) l ON true
  LEFT JOIN LATERAL(SELECT o.order_number,o.order_code,o.customer_name,o.customer_trade_name,o.customer_legal_name
   FROM public.production_orders o WHERE o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id) OFFSET 0) o ON true
  LEFT JOIN LATERAL(SELECT b.general_lot_code FROM public.promob_import_batches b
   WHERE b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) OFFSET 0) b ON true
 )
 SELECT jsonb_build_object('sector_id',selected,'format',jsonb_build_object('width_mm',105,'height_mm',90),
  'rows',coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.saved_at DESC,p.id DESC) FROM contextual p),'[]'::jsonb),
  'has_more',(SELECT count(*)>p_limit FROM eligible),'saved_count',saved,'removed_count',removed,'shared_count',shared) INTO result;
 RETURN result;
END;
$function$;
REVOKE ALL ON FUNCTION public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[]) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[]) TO authenticated;

DO $postflight$
DECLARE relation_name text; observed jsonb; expected_hashes jsonb:=$saved_label_hashes${"private.saved_piece_labels_v1":"b01ce0f3cba2819b9c5e22b3cfff6455","private.saved_piece_label_recipients_v1":"025945f417e0bfefaebd4bfc9c144f3b"}$saved_label_hashes$::jsonb;
BEGIN
FOR relation_name IN SELECT jsonb_object_keys(expected_hashes) LOOP
 
 SELECT jsonb_build_object('owner',pg_get_userbyid(c.relowner),'kind',c.relkind,'rls',c.relrowsecurity,'forced',c.relforcerowsecurity,
 'acl',(SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN a.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(a.grantee) END,'privilege',a.privilege_type,'grantable',a.is_grantable) ORDER BY a.grantee::regrole::text,a.privilege_type) FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a),
 'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'required',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid),
  'acl',(SELECT jsonb_agg(jsonb_build_object('grantee',CASE WHEN x.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(x.grantee) END,'privilege',x.privilege_type,'grantable',x.is_grantable) ORDER BY x.grantee::regrole::text,x.privilege_type) FROM aclexplode(a.attacl) x)) ORDER BY a.attnum)
 FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped),
 'triggers',(SELECT coalesce(jsonb_agg(jsonb_build_object('name',t.tgname,'definition',pg_get_triggerdef(t.oid),'enabled',t.tgenabled) ORDER BY t.tgname),'[]'::jsonb) FROM pg_trigger t WHERE t.tgrelid=c.oid AND NOT t.tgisinternal),
 'constraints',(SELECT jsonb_agg(jsonb_build_object('name',k.conname,'type',k.contype,'definition',pg_get_constraintdef(k.oid),'valid',k.convalidated) ORDER BY k.conname) FROM pg_constraint k WHERE k.conrelid=c.oid),
 'indexes',(SELECT jsonb_agg(jsonb_build_object('name',i.relname,'definition',pg_get_indexdef(i.oid),'valid',x.indisvalid,'ready',x.indisready) ORDER BY i.relname) FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indrelid=c.oid),
 'policies',(SELECT jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,'permissive',p.polpermissive,'roles',(SELECT jsonb_agg(r.oid::regrole::text ORDER BY r.oid::regrole::text) FROM unnest(p.polroles) r(oid)),
 'qual',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname) FROM pg_policy p WHERE p.polrelid=c.oid))
 FROM pg_class c WHERE c.oid=to_regclass(relation_name) INTO observed;
 IF observed IS NULL OR md5(observed::text) IS DISTINCT FROM expected_hashes->>relation_name THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_RELATION_DRIFT'; END IF;
  END LOOP;
IF NOT coalesce((SELECT md5(prosrc)='04bd67efc67af0d3f41bed4e0a0b55be' AND proowner='postgres'::regrole AND prosecdef=false AND provolatile='v' AND proparallel='u' AND proisstrict=false AND proretset=false
 AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND prokind='f' AND pg_get_function_result(oid)='jsonb' AND pg_get_function_arguments(oid)='p_action text, p_piece_ids uuid[] DEFAULT ''{}''::uuid[], p_limit integer DEFAULT 50, p_offset integer DEFAULT 0, p_recipient_ids uuid[] DEFAULT ''{}''::uuid[]'
 FROM pg_proc WHERE oid=to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])')),false)
 OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])') AND(a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
 OR NOT coalesce(has_function_privilege('authenticated',to_regprocedure('public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[])'),'EXECUTE'),false) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_FUNCTION_DRIFT'; END IF;
IF NOT coalesce((SELECT md5(prosrc)='42694dd8c03f330662d241c48696e23c' AND proowner='postgres'::regrole AND prosecdef=true AND provolatile='s' AND proparallel='u' AND proisstrict=false AND proretset=true
 AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND prokind='f' AND pg_get_function_result(oid)='TABLE(id uuid, name text)' AND pg_get_function_arguments(oid)='p_sector uuid, p_ids uuid[] DEFAULT NULL::uuid[], p_limit integer DEFAULT 51, p_offset integer DEFAULT 0'
 FROM pg_proc WHERE oid=to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)')),false)
 OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)') AND(a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
 OR NOT coalesce(has_function_privilege('authenticated',to_regprocedure('private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)'),'EXECUTE'),false) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_FUNCTION_DRIFT'; END IF;
END $postflight$;
NOTIFY pgrst,'reload schema';
COMMIT;
