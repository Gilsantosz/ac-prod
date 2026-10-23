-- Once references exist, retain them and use a reviewed roll-forward.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
SET LOCAL search_path=pg_catalog;
DO $rollback_guard$
DECLARE relation_name text; observed jsonb; expected_hashes jsonb:=$saved_label_hashes${"private.saved_piece_labels_v1":"b01ce0f3cba2819b9c5e22b3cfff6455","private.saved_piece_label_recipients_v1":"025945f417e0bfefaebd4bfc9c144f3b"}$saved_label_hashes$::jsonb;
BEGIN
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
IF to_regclass('private.saved_piece_labels_v1') IS NOT NULL THEN IF EXISTS(SELECT 1 FROM private.saved_piece_labels_v1) THEN RAISE EXCEPTION 'SAVED_PIECE_LABELS_DATA_PRESENT_ROLL_FORWARD_REQUIRED'; END IF; END IF;
END $rollback_guard$;
DROP FUNCTION IF EXISTS public.saved_piece_labels_v1(text,uuid[],integer,integer,uuid[]);
DO $policy_dependency$ BEGIN IF to_regclass('private.saved_piece_labels_v1') IS NOT NULL THEN DROP POLICY IF EXISTS saved_labels_own_select ON private.saved_piece_labels_v1; END IF; END $policy_dependency$;
DROP TABLE IF EXISTS private.saved_piece_label_recipients_v1;
DROP TABLE IF EXISTS private.saved_piece_labels_v1;
DROP FUNCTION IF EXISTS private.saved_piece_label_people_v1(uuid,uuid[],integer,integer);
NOTIFY pgrst,'reload schema';
COMMIT;
