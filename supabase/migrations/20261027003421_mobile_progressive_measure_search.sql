-- Progressive measure grammar shared by mobile and lot consultation. No production rows are modified.
DO $guard$ BEGIN
 IF md5(pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure))<>'ec47a838d12d5d13b22255445f53f47d' THEN RAISE EXCEPTION 'MOBILE_MEASURE_SEARCH_FUNCTION_DRIFT'; END IF;
END $guard$;
CREATE FUNCTION private.parse_piece_measure_search_v1(p_text text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $parse$
DECLARE raw text:=btrim(replace(coalesce(p_text,''),chr(160),' ')); body text; parts text[]; tokens text[]:='{}'; vals numeric[]:='{}'; completed numeric[]; token text; amount numeric; i integer; closed boolean; is_trailing boolean; partial boolean; prefix text;
BEGIN
 IF raw='' THEN RETURN jsonb_build_object('values','[]'::jsonb,'completed','[]'::jsonb,'prefix',NULL,'normalized',''); END IF;
 IF length(raw)>120 OR raw~'[[:cntrl:]]' THEN RETURN NULL; END IF;
 closed:=raw~*'mm[[:space:]]*$';
 body:=btrim(regexp_replace(raw,'mm','','gi'));
 body:=regexp_replace(body,'[[:space:]]*[x×][[:space:]]*','x','gi');
 body:=regexp_replace(body,'[[:space:]]+','x','g');
 is_trailing:=right(body,1)='x'; parts:=string_to_array(body,'x');
 IF is_trailing THEN parts:=parts[1:cardinality(parts)-1]; END IF;
 IF cardinality(parts)=0 OR cardinality(parts)+(CASE WHEN is_trailing THEN 1 ELSE 0 END)>8 OR closed AND is_trailing THEN RETURN NULL; END IF;
 FOR i IN 1..cardinality(parts) LOOP
  partial:=NOT closed AND NOT is_trailing AND i=cardinality(parts);
  IF partial AND parts[i]!~'^[0-9]+([.,][0-9]*)?$' OR NOT partial AND parts[i]!~'^[0-9]+([.,][0-9]+)?$' THEN RETURN NULL; END IF;
  token:=regexp_replace(replace(parts[i],',','.'),'^0+([0-9])','\1');
  amount:=rtrim(token,'.')::numeric;
  IF amount<0 OR amount>100000 OR NOT partial AND amount=0 THEN RETURN NULL; END IF;
  tokens:=array_append(tokens,token); vals:=array_append(vals,amount);
 END LOOP;
 prefix:=CASE WHEN closed THEN NULL WHEN is_trailing THEN '' ELSE tokens[cardinality(tokens)] END;
 completed:=CASE WHEN NOT closed AND NOT is_trailing THEN coalesce(vals[1:cardinality(vals)-1],'{}'::numeric[]) ELSE vals END;
 RETURN jsonb_build_object('values',to_jsonb(vals),'completed',to_jsonb(completed),'prefix',prefix,'normalized',array_to_string(tokens,'x')||CASE WHEN is_trailing THEN 'x' WHEN closed THEN 'mm' ELSE '' END);
END $parse$;

CREATE FUNCTION private.matches_piece_measure_search_v1(p_name text,p_description text,p_length numeric,p_width numeric,p_height numeric,p_thickness numeric,p_search jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog AS $match$
DECLARE descr text; found text[]; seq numeric[]; segments text[]; required numeric[]; prefix text; size integer; first_index integer; j integer; amount numeric; ok boolean; first_needle text;
BEGIN
 IF p_search IS NULL THEN RETURN false; END IF;
 -- Cheap necessary numeric cue before extracting source sequences per row.
 first_needle:=CASE WHEN jsonb_array_length(p_search->'completed')>0 THEN trim_scale((p_search#>>'{completed,0}')::numeric)::text
  WHEN (p_search->>'prefix')~'^[0-9]+$' THEN p_search->>'prefix' ELSE NULL END;
 IF first_needle IS NOT NULL AND strpos(replace(concat_ws(' ',p_name,p_description,p_length::text,p_width::text,p_height::text,p_thickness::text),',','.'),first_needle)=0 THEN RETURN false; END IF;
 FOREACH descr IN ARRAY ARRAY[p_name,p_description] LOOP
  SELECT array_agg(m[1]) INTO found FROM regexp_matches(coalesce(descr,''),'(?<![0-9.,])([0-9]+(?:[.,][0-9]+)?[[:space:]]*[x×][[:space:]]*[0-9]+(?:[.,][0-9]+)?[[:space:]]*[x×][[:space:]]*[0-9]+(?:[.,][0-9]+)?(?:[[:space:]]*[x×][[:space:]]*[0-9]+(?:[.,][0-9]+)?)*)(?![0-9.,])','gi') m;
  IF cardinality(found)=1 THEN
   segments:=regexp_split_to_array(replace(found[1],',','.'),'[[:space:]]*[x×][[:space:]]*','i');
   SELECT array_agg(x::numeric ORDER BY n) INTO seq FROM unnest(segments) WITH ORDINALITY a(x,n);
   IF cardinality(seq)<=8 AND NOT EXISTS(SELECT 1 FROM unnest(seq) x WHERE x<=0) THEN EXIT; END IF;
   seq:=NULL;
  END IF;
 END LOOP;
 seq:=coalesce(seq,ARRAY[coalesce(p_length,p_height),p_width,p_thickness]);
 SELECT coalesce(array_agg(x::numeric ORDER BY n),'{}'::numeric[]) INTO required FROM jsonb_array_elements_text(p_search->'completed') WITH ORDINALITY a(x,n);
 prefix:=p_search->>'prefix'; size:=cardinality(required)+CASE WHEN prefix IS NULL THEN 0 ELSE 1 END;
 IF size=0 THEN RETURN true; END IF;
 IF cardinality(seq)<size THEN RETURN false; END IF;
 FOR first_index IN 1..cardinality(seq)-size+1 LOOP
  ok:=true;
  FOR j IN 1..cardinality(required) LOOP
   IF seq[first_index+j-1] IS DISTINCT FROM required[j] THEN ok:=false; EXIT; END IF;
  END LOOP;
  IF ok AND prefix IS NOT NULL THEN
   amount:=seq[first_index+cardinality(required)];
   ok:=amount>0 AND (left(amount::text,length(prefix))=prefix OR (prefix<>'' AND amount=rtrim(prefix,'.')::numeric));
  END IF;
  IF coalesce(ok,false) THEN RETURN true; END IF;
 END LOOP;
 RETURN false;
END $match$;
REVOKE ALL ON FUNCTION private.parse_piece_measure_search_v1(text) FROM PUBLIC,anon,service_role;
REVOKE ALL ON FUNCTION private.matches_piece_measure_search_v1(text,text,numeric,numeric,numeric,numeric,jsonb) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.parse_piece_measure_search_v1(text) TO authenticated;
GRANT EXECUTE ON FUNCTION private.matches_piece_measure_search_v1(text,text,numeric,numeric,numeric,numeric,jsonb) TO authenticated;

CREATE OR REPLACE FUNCTION public.search_mobile_pieces_v1(p_query text DEFAULT ''::text, p_filters jsonb DEFAULT '{}'::jsonb, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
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
  IF key NOT IN('lot','order','traceability','machining','name','customer','color','material','length','width','height','thickness','measure_search') THEN
   RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_UNKNOWN_FILTER' USING ERRCODE='22023';
  END IF;
  IF value='null'::jsonb OR value='""'::jsonb THEN filters:=filters-key; CONTINUE; END IF;
  IF key='measure_search' THEN
   IF jsonb_typeof(value)<>'string' OR btrim(value#>>'{}')='' OR private.parse_piece_measure_search_v1(value#>>'{}') IS NULL THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_MEASURE' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],private.parse_piece_measure_search_v1(value#>>'{}'));
  ELSIF key IN('length','width','height','thickness') THEN
   IF jsonb_typeof(value) NOT IN('number','string') OR (value#>>'{}')!~'^\d+([.,]\d+)?$'
    OR replace(value#>>'{}',',','.')::numeric NOT BETWEEN 0.000001 AND 100000 THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_MEASURE' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],to_jsonb(replace(value#>>'{}',',','.')::numeric));
  ELSE
   IF jsonb_typeof(value)<>'string' OR char_length(btrim(value#>>'{}')) NOT BETWEEN 1 AND 80 OR (value#>>'{}')~'[[:cntrl:]]' THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_FILTER' USING ERRCODE='22023';
   END IF;
   IF key<>'traceability' AND cardinality(private.mobile_piece_search_terms_v1(value#>>'{}'))=0 THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_FILTER' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));
  END IF;
 END LOOP;
 IF term='' AND filters='{}'::jsonb THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_EMPTY' USING ERRCODE='22023'; END IF;
 tokens:=private.mobile_piece_search_terms_v1(term);
 IF cardinality(tokens)>12 THEN RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_TOO_MANY_TERMS' USING ERRCODE='22023'; END IF;
 -- Pick a necessary token to reduce parent lookups before evaluating all cues.
 -- This is a superset filter, never an authorization or identity decision.
 SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL
  SELECT cue.token FROM jsonb_each_text(filters) f
  CROSS JOIN LATERAL unnest(CASE WHEN f.key='traceability'
   THEN ARRAY[private.mobile_piece_search_normalize_v1(f.value)] ELSE private.mobile_piece_search_terms_v1(f.value) END) cue(token)
  WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token)
 ORDER BY char_length(token) DESC,token LIMIT 1;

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
 -- A true registered identifier always uses its original literal cue. Parsing
 -- human label syntax must never prevent an exact code, even if it has colons.
 IF exact_ids IS NOT NULL AND term<>'' THEN
  tokens:=regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+');
 END IF;
 IF cardinality(tokens)=0 AND filters='{}'::jsonb THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_EMPTY' USING ERRCODE='22023';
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
   AND (NOT($2?'measure_search') OR private.matches_piece_measure_search_v1(p.piece_name,p.description,p.length,p.width,p.height,p.thickness,$2->'measure_search'))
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
    CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) OR upper(p.piece_code)=upper(nullif($2->>'machining','')) THEN 'piece_code' END,
    CASE WHEN upper(p.machining_side_a)=upper(nullif($5,'')) THEN 'machining_side_a' END,
    CASE WHEN upper(p.machining_side_b)=upper(nullif($5,'')) THEN 'machining_side_b' END,
    CASE WHEN upper(p.machining_code)=upper(nullif($5,'')) THEN 'machining_code' END],NULL) AS matched_fields
  FROM contextual p
  WHERE NOT EXISTS(SELECT 1 FROM unnest($3) token WHERE strpos(
    private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_uid,p.traceability_code,p.piece_code,p.piece_name,p.description,
     p.material,p.color,p.machining_side_a,p.machining_side_b,p.machining_code,p.lot_search,p.order_search,p.customer_search,
     p.length::text,p.width::text,p.height::text,p.thickness::text)),token)=0)
   AND (NOT($2?'lot') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'lot')) cue WHERE strpos(p.lot_search,cue)=0))
   AND (NOT($2?'order') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'order')) cue WHERE strpos(p.order_search,cue)=0))
   AND (NOT($2?'customer') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'customer')) cue WHERE strpos(p.customer_search,cue)=0))
   AND (NOT($2?'traceability') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_uid,p.traceability_code)),private.mobile_piece_search_normalize_v1($2->>'traceability'))>0)
   AND (NOT($2?'machining') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'machining')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_code,p.machining_side_a,p.machining_side_b,p.machining_code)),cue)=0))
   AND (NOT($2?'name') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'name')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),cue)=0))
   AND (NOT($2?'material') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'material')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.material),cue)=0))
   AND (NOT($2?'color') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'color')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),cue)=0))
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
$function$
;
NOTIFY pgrst,'reload schema';

