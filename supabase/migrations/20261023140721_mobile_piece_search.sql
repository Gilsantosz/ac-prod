-- Mobile consultation searches retained history; it does not mutate pieces,
-- archive state, permissions, accounting, scans or existing read policies.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure)) IS DISTINCT FROM '81747225a5165a66104b9216bb07a6b5'
  OR md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure)) IS DISTINCT FROM 'f536a58c3268f186082c00e9173f7930' THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_AUTH_SOURCE_DRIFT';
 END IF;
 IF EXISTS(SELECT 1 FROM unnest(ARRAY['public.production_pieces','public.production_lots','public.production_orders','public.promob_import_batches']) relation(name)
  LEFT JOIN pg_class c ON c.oid=to_regclass(relation.name)
  WHERE c.oid IS NULL OR c.relkind<>'r' OR c.relowner<>'postgres'::regrole OR NOT c.relrowsecurity
   OR NOT has_table_privilege('authenticated',c.oid,'SELECT')) THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_RELATION_CONTRACT_DRIFT';
 END IF;
 IF to_regprocedure('private.mobile_piece_search_normalize_v1(text)') IS NOT NULL AND NOT coalesce((SELECT md5(prosrc)='dbe1240e874a0b63540114be9298885b' AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] AND NOT proretset AND NOT proisstrict AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) AND has_function_privilege('authenticated',oid,'EXECUTE') FROM pg_proc WHERE oid=to_regprocedure('private.mobile_piece_search_normalize_v1(text)')),false) THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_OBJECT_COLLISION'; END IF;
 IF to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)') IS NOT NULL AND NOT coalesce((SELECT md5(prosrc)='ac813594d2fcc4c9bf31167c6fc19af4' AND proowner='postgres'::regrole AND NOT prosecdef AND proconfig=ARRAY['search_path=pg_catalog'] AND NOT proretset AND NOT proisstrict AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(proacl,acldefault('f',proowner))) a WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) AND has_function_privilege('authenticated',oid,'EXECUTE') FROM pg_proc WHERE oid=to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)')),false) THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_OBJECT_COLLISION'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION private.mobile_piece_search_normalize_v1(p_text text)
RETURNS text LANGUAGE sql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog
AS $normalize$
 SELECT translate(upper(coalesce(p_text,'')),
 'ÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ','AAAAAEEEEIIIIOOOOOUUUUC');
$normalize$;
CREATE OR REPLACE FUNCTION public.search_mobile_pieces_v1(
 p_query text DEFAULT '',p_filters jsonb DEFAULT '{}'::jsonb,p_limit integer DEFAULT 20,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog
AS $search$
DECLARE
 selected uuid; term text:=btrim(coalesce(p_query,'')); filters jsonb:=coalesce(p_filters,'{}'::jsonb);
 key text; value jsonb; needle text; tokens text[]; result jsonb; identity_term text; exact_ids uuid[]; query_sql text;
BEGIN
 -- Actual SQL role, active profile/page permission and selected workspace are
 -- checked anew. Base/parent SELECTs remain in the invoker's RLS/ACL context.
 IF current_user IS DISTINCT FROM 'authenticated' OR auth.uid() IS NULL
  OR public.can_view_order_consultation() IS DISTINCT FROM true THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_ACCESS_DENIED' USING ERRCODE='42501';
 END IF;
 selected:=private.ws_requested_sector();
 IF selected IS NULL THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_SECTOR_REQUIRED' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 30 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 300
  OR char_length(term)>120 OR (term<>'' AND char_length(term)<3) OR term~'[[:cntrl:]]'
  OR jsonb_typeof(filters)<>'object' THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 FOR key,value IN SELECT f.key,f.value FROM jsonb_each(filters) f LOOP
  IF key NOT IN('lot','order','traceability','machining','name','customer','color','material','length','width','height','thickness') THEN
   RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_UNKNOWN_FILTER' USING ERRCODE='22023';
  END IF;
  IF value='null'::jsonb OR value='""'::jsonb THEN filters:=filters-key; CONTINUE; END IF;
  IF key IN('length','width','height','thickness') THEN
   IF jsonb_typeof(value) NOT IN('number','string') OR (value#>>'{}')!~'^\d+([.,]\d+)?$'
    OR replace(value#>>'{}',',','.')::numeric NOT BETWEEN 0.000001 AND 100000 THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_MEASURE' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],to_jsonb(replace(value#>>'{}',',','.')::numeric));
  ELSE
   IF jsonb_typeof(value)<>'string' OR char_length(btrim(value#>>'{}')) NOT BETWEEN 1 AND 80 OR (value#>>'{}')~'[[:cntrl:]]' THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_FILTER' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));
  END IF;
 END LOOP;
 IF term='' AND filters='{}'::jsonb THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_EMPTY' USING ERRCODE='22023'; END IF;
 tokens:=CASE WHEN term='' THEN ARRAY[]::text[] ELSE regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+') END;
 IF cardinality(tokens)>12 THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_TOO_MANY_TERMS' USING ERRCODE='22023'; END IF;
 -- Pick a necessary token to reduce parent lookups before evaluating all cues.
 -- This is a superset filter, never an authorization or identity decision.
 SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL SELECT private.mobile_piece_search_normalize_v1(f.value) FROM jsonb_each_text(filters) f WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token) ORDER BY char_length(token) DESC,token LIMIT 1;

 identity_term:=coalesce(nullif(term,''),nullif(filters->>'traceability',''));
 IF identity_term IS NOT NULL THEN
  -- Indexed strong-code lookup still runs as the authenticated invoker, with
  -- all current piece RLS. Exact registered text preserves zeros and letter case.
  SELECT array_agg(p.id ORDER BY p.id) INTO exact_ids FROM (
   SELECT physical.id FROM public.production_pieces physical
   WHERE physical.piece_uid=identity_term OR physical.traceability_code=identity_term
   LIMIT 51
  ) p;
  -- Never truncate unexpected duplicate identities into false uniqueness.
  IF cardinality(exact_ids)>50 THEN exact_ids:=NULL; END IF;
 END IF;
 query_sql:=$mobile_query$ WITH
 base AS MATERIALIZED (
  SELECT p.id,p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,p.material,p.color,
   p.length,p.width,p.height,p.thickness,p.machining_side_a,p.machining_side_b,p.machining_code,
   p.lot_id,p.production_order_id,p.pcp_import_batch_id,p.general_lot_code,p.order_number,p.customer_name,
   p.status,p.current_stage,p.route_steps,p.completed_steps,p.is_replacement,p.is_active
  FROM public.production_pieces p
  WHERE (CASE WHEN $2?'length' AND $2?'width' THEN
    (p.length=($2->>'length')::numeric AND p.width=($2->>'width')::numeric)
    OR (p.length=($2->>'width')::numeric AND p.width=($2->>'length')::numeric)
   ELSE (NOT($2?'length') OR p.length=($2->>'length')::numeric)
    AND (NOT($2?'width') OR p.width=($2->>'width')::numeric) END)
   AND (NOT($2?'height') OR p.height=($2->>'height')::numeric)
   AND (NOT($2?'thickness') OR p.thickness=($2->>'thickness')::numeric)
   AND /*MOBILE_SOURCE_SCOPE*/
 ),
 contextual AS MATERIALIZED (
  SELECT p.id,p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,p.material,p.color,
   p.length,p.width,p.height,p.thickness,p.machining_side_a,p.machining_side_b,p.machining_code,p.lot_id,
   coalesce(p.production_order_id,l.production_order_id,l.order_id) AS production_order_id,
   coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) AS pcp_import_batch_id,
   coalesce(nullif(p.general_lot_code,''),b.general_lot_code,l.general_lot_code) AS general_lot_code,
   coalesce(nullif(p.order_number,''),o.order_number,o.order_code,l.order_number) AS order_number,
   coalesce(nullif(p.customer_name,''),o.customer_name,o.customer_trade_name,o.customer_legal_name,l.customer_name) AS customer_name,
   p.status,p.current_stage,p.route_steps,p.completed_steps,p.is_replacement,p.is_active,
   CASE WHEN $2?'length' AND $2?'width' THEN
    CASE WHEN p.length=($2->>'length')::numeric AND p.width=($2->>'width')::numeric
     THEN 'registered' ELSE 'swapped_face' END ELSE NULL END AS matched_measure_orientation,
   private.mobile_piece_search_normalize_v1(concat_ws(' ',p.general_lot_code,b.general_lot_code,l.general_lot_code,l.lot_code)) AS lot_search,
   private.mobile_piece_search_normalize_v1(concat_ws(' ',p.order_number,o.order_number,o.order_code,o.customer_order_number,o.system_order_number,l.order_number)) AS order_search,
   private.mobile_piece_search_normalize_v1(concat_ws(' ',p.customer_name,o.customer_name,o.customer_trade_name,o.customer_legal_name,l.customer_name)) AS customer_search
  FROM base p
  LEFT JOIN LATERAL(SELECT l.lot_code,l.general_lot_code,l.order_number,l.customer_name,l.production_order_id,l.order_id,l.pcp_import_batch_id
   FROM public.production_lots l WHERE l.id=p.lot_id OFFSET 0) l ON true
  LEFT JOIN LATERAL(SELECT o.order_number,o.order_code,o.customer_order_number,o.system_order_number,o.customer_name,o.customer_trade_name,o.customer_legal_name
   FROM public.production_orders o WHERE o.id=coalesce(p.production_order_id,l.production_order_id,l.order_id) OFFSET 0) o ON true
  LEFT JOIN LATERAL(SELECT b.general_lot_code FROM public.promob_import_batches b
   WHERE b.id=coalesce(p.pcp_import_batch_id,l.pcp_import_batch_id) OFFSET 0) b ON true
 ),
 matched AS MATERIALIZED (
  SELECT p.*,
   array_remove(ARRAY[
    CASE WHEN p.piece_uid IN(nullif($5,''),nullif($2->>'traceability','')) THEN 'piece_uid' END,
    CASE WHEN p.traceability_code IN(nullif($5,''),nullif($2->>'traceability','')) THEN 'traceability_code' END,
    CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) THEN 'piece_code' END,
    CASE WHEN upper(p.machining_side_a)=upper(nullif($5,'')) THEN 'machining_side_a' END,
    CASE WHEN upper(p.machining_side_b)=upper(nullif($5,'')) THEN 'machining_side_b' END,
    CASE WHEN upper(p.machining_code)=upper(nullif($5,'')) THEN 'machining_code' END],NULL) AS matched_fields
  FROM contextual p
  WHERE NOT EXISTS(SELECT 1 FROM unnest($3) token WHERE strpos(
    private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,
     p.material,p.color,p.machining_side_a,p.machining_side_b,p.machining_code,p.lot_search,p.order_search,p.customer_search,
     p.length::text,p.width::text,p.height::text,p.thickness::text)),token)=0)
   AND (NOT($2?'lot') OR strpos(p.lot_search,private.mobile_piece_search_normalize_v1($2->>'lot'))>0)
   AND (NOT($2?'order') OR strpos(p.order_search,private.mobile_piece_search_normalize_v1($2->>'order'))>0)
   AND (NOT($2?'customer') OR strpos(p.customer_search,private.mobile_piece_search_normalize_v1($2->>'customer'))>0)
   AND (NOT($2?'traceability') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_uid,p.traceability_code)),private.mobile_piece_search_normalize_v1($2->>'traceability'))>0)
   AND (NOT($2?'machining') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.machining_side_a,p.machining_side_b,p.machining_code)),private.mobile_piece_search_normalize_v1($2->>'machining'))>0)
   AND (NOT($2?'name') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),private.mobile_piece_search_normalize_v1($2->>'name'))>0)
   AND (NOT($2?'material') OR strpos(private.mobile_piece_search_normalize_v1(p.material),private.mobile_piece_search_normalize_v1($2->>'material'))>0)
   AND (NOT($2?'color') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),private.mobile_piece_search_normalize_v1($2->>'color'))>0)
 ),
 strong AS MATERIALIZED(SELECT id FROM matched WHERE matched_fields && ARRAY['piece_uid','traceability_code']::text[] ORDER BY id LIMIT 2),
 page AS MATERIALIZED(SELECT p.* FROM matched p ORDER BY (p.matched_fields && ARRAY['piece_uid','traceability_code']::text[]) DESC,p.id LIMIT $7+1 OFFSET $8),
 visible AS(SELECT p.* FROM page p ORDER BY (p.matched_fields && ARRAY['piece_uid','traceability_code']::text[]) DESC,p.id LIMIT $7)
 SELECT jsonb_build_object('sector_id',$6,
  'rows',coalesce((SELECT jsonb_agg(to_jsonb(p)-'lot_search'-'order_search'-'customer_search'
    ORDER BY (p.matched_fields && ARRAY['piece_uid','traceability_code']::text[]) DESC,p.id) FROM visible p),'[]'::jsonb),
  'has_more',(SELECT count(*)>$7 FROM page),
  'match_kind',CASE WHEN $8=0 AND (SELECT count(*) FROM strong)=1 THEN 'exact_identifier' ELSE 'candidates' END,
  'exact_piece_id',CASE WHEN $8=0 AND (SELECT count(*) FROM strong)=1 THEN (SELECT id FROM strong LIMIT 1) ELSE NULL END)$mobile_query$;
 query_sql:=replace(query_sql,'/*MOBILE_SOURCE_SCOPE*/',CASE WHEN exact_ids IS NOT NULL
  THEN 'p.id=ANY($1::uuid[])' ELSE $mobile_broad$($4 IS NULL OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',
     p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,p.material,p.color,
     p.machining_side_a,p.machining_side_b,p.machining_code,p.general_lot_code,p.order_number,p.customer_name,
     p.length::text,p.width::text,p.height::text,p.thickness::text)),$4)>0
    OR p.lot_id IN(SELECT l.id FROM public.production_lots l WHERE strpos(private.mobile_piece_search_normalize_v1(
       concat_ws(' ',l.lot_code,l.general_lot_code,l.order_number,l.customer_name)),$4)>0
       OR l.pcp_import_batch_id IN(SELECT b.id FROM public.promob_import_batches b WHERE strpos(private.mobile_piece_search_normalize_v1(b.general_lot_code),$4)>0)
       OR coalesce(l.production_order_id,l.order_id) IN(SELECT o.id FROM public.production_orders o WHERE strpos(private.mobile_piece_search_normalize_v1(
        concat_ws(' ',o.order_number,o.order_code,o.customer_order_number,o.system_order_number,o.customer_name,o.customer_legal_name,o.customer_trade_name)),$4)>0))
    OR p.production_order_id IN(SELECT o.id FROM public.production_orders o WHERE strpos(private.mobile_piece_search_normalize_v1(
       concat_ws(' ',o.order_number,o.order_code,o.customer_order_number,o.system_order_number,o.customer_name,o.customer_legal_name,o.customer_trade_name)),$4)>0)
    OR p.pcp_import_batch_id IN(SELECT b.id FROM public.promob_import_batches b WHERE strpos(private.mobile_piece_search_normalize_v1(b.general_lot_code),$4)>0))$mobile_broad$ END);
 EXECUTE query_sql INTO result USING exact_ids,filters,tokens,needle,term,selected,p_limit,p_offset;
 RETURN result;
END;
$search$;
REVOKE ALL ON FUNCTION private.mobile_piece_search_normalize_v1(text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.mobile_piece_search_normalize_v1(text) TO authenticated;
REVOKE ALL ON FUNCTION public.search_mobile_pieces_v1(text,jsonb,integer,integer) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.search_mobile_pieces_v1(text,jsonb,integer,integer) TO authenticated;
DO $postflight$
BEGIN
 IF NOT coalesce((SELECT md5(prosrc)='dbe1240e874a0b63540114be9298885b' AND proowner='postgres'::regrole AND NOT prosecdef AND provolatile='i' AND proparallel='s' AND NOT proisstrict AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND NOT proretset FROM pg_proc WHERE oid=to_regprocedure('private.mobile_piece_search_normalize_v1(text)')),false)
  OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('private.mobile_piece_search_normalize_v1(text)') AND (a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
  OR NOT has_function_privilege('authenticated','private.mobile_piece_search_normalize_v1(text)','EXECUTE') THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INSTALLATION_DRIFT'; END IF;
 IF NOT coalesce((SELECT md5(prosrc)='ac813594d2fcc4c9bf31167c6fc19af4' AND proowner='postgres'::regrole AND NOT prosecdef AND provolatile='s' AND proparallel='u' AND NOT proisstrict AND proconfig=ARRAY['search_path=pg_catalog']::text[] AND NOT proretset FROM pg_proc WHERE oid=to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)')),false)
  OR EXISTS(SELECT 1 FROM pg_proc p,LATERAL aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a WHERE p.oid=to_regprocedure('public.search_mobile_pieces_v1(text,jsonb,integer,integer)') AND (a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable))
  OR NOT has_function_privilege('authenticated','public.search_mobile_pieces_v1(text,jsonb,integer,integer)','EXECUTE') THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INSTALLATION_DRIFT'; END IF;
END $postflight$;
NOTIFY pgrst,'reload schema';
COMMIT;
