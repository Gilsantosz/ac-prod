-- Human search cues only; literal identity, invoker RLS, numeric filters and DTO are retained.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $preflight$
BEGIN
 IF md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure)) IS DISTINCT FROM '81747225a5165a66104b9216bb07a6b5'
  OR md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure)) IS DISTINCT FROM 'f536a58c3268f186082c00e9173f7930'
  OR md5((SELECT prosrc FROM pg_proc WHERE oid='private.mobile_piece_search_normalize_v1(text)'::regprocedure)) IS DISTINCT FROM 'dbe1240e874a0b63540114be9298885b'
 THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_AUTH_SOURCE_DRIFT'; END IF;
 IF to_regprocedure('private.mobile_piece_search_terms_v1(text)') IS NOT NULL
  AND NOT coalesce((SELECT p.proowner='postgres'::regrole AND NOT p.prosecdef AND p.provolatile='i' AND p.proparallel='s'
  AND NOT p.proisstrict AND NOT p.proretset AND p.prokind='f' AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') AND p.prorettype='text[]'::regtype AND p.proargtypes::text='25'
  AND p.proconfig=ARRAY['search_path=pg_catalog']::text[] AND md5(p.prosrc)='9ac2be2f1e101d0615ef131695611ab3'
  AND has_function_privilege('authenticated',p.oid,'EXECUTE')
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) FROM pg_proc p WHERE oid=to_regprocedure('private.mobile_piece_search_terms_v1(text)')),false)
 THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_HELPER_DRIFT'; END IF;
END $preflight$;
CREATE OR REPLACE FUNCTION private.mobile_piece_search_terms_v1(p_text text)
RETURNS text[] LANGUAGE plpgsql IMMUTABLE PARALLEL SAFE SECURITY INVOKER SET search_path=pg_catalog
AS $terms$DECLARE
 normalized text; remaining text; rebuilt text:=''; matched text[];
 token text; measure_number text; measure_tokens text[]; span_start integer;
 result text[]:=ARRAY[]::text[];
BEGIN
 IF char_length(coalesce(p_text,''))>120 THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_INPUT' USING ERRCODE='22023';
 END IF;
 normalized:=private.mobile_piece_search_normalize_v1(p_text);
 -- Only explicit, known label headings are syntax. Unknown words and adjectives
 -- remain evidence; no fuzzy spelling, identity repair or OCR confidence guess.
 normalized:=regexp_replace(normalized,
  '(^|[[:space:];|/])(?:CODIGO DE RASTREABILIDADE|CODIGO DE USINAGEM|RASTREABILIDADE|RASTREIO|USINAGEM|CLIENTE|PEDIDO|LOTE GERAL|LOTE|PECA|DESCRICAO|MATERIAL|COR/CAVA|COR|MEDIDAS|DIMENSOES)[[:space:]]*:[[:space:]]*','\1','g');
 -- Normalize exact measurement spans, rebuilding the text around each span.
 -- Replacing a whole string or numeric substring could corrupt a neighboring
 -- program or another number. Neither is rewritten here.
 remaining:=normalized;
 LOOP
  matched:=regexp_match(remaining,
   '((?:^|[[:space:]:;|/])([0-9][0-9.,]*(?:[[:space:]]*[X×][[:space:]]*[0-9][0-9.,]*){1,2}(?:[[:space:]]*MM)?|[0-9][0-9.,]*[[:space:]]*MM))(?=[[:space:];|/]|$)');
  EXIT WHEN matched IS NULL;
  span_start:=strpos(remaining,matched[1]);
  measure_tokens:=ARRAY[]::text[];
  FOR measure_number IN SELECT numeric_match[1] FROM regexp_matches(matched[2],'([0-9][0-9.,]*)','g') numeric_match LOOP
   token:=measure_number;
   IF token ~ '^[0-9]{1,3}(\.[0-9]{3})+(,[0-9]+)?$' THEN token:=replace(token,'.',''); END IF;
   IF token ~ '^[0-9]+[.,][0-9]+$' THEN
    token:=trim(trailing '.' FROM trim(trailing '0' FROM replace(token,',','.')));
   END IF;
   measure_tokens:=array_append(measure_tokens,token);
  END LOOP;
  rebuilt:=rebuilt||substr(remaining,1,span_start-1)
   ||left(matched[1],char_length(matched[1])-char_length(matched[2]))
   ||array_to_string(measure_tokens,' ');
  remaining:=substr(remaining,span_start+char_length(matched[1]));
 END LOOP;
 normalized:=rebuilt||remaining;
 FOREACH token IN ARRAY regexp_split_to_array(normalized,'[[:space:];|/:]+') LOOP
  -- Outside explicit dimensions text is literal, including leading zeros,
  -- decimal punctuation and program names. SQL wildcards have no special role.
  IF token<>'' AND NOT token=ANY(result) THEN result:=array_append(result,token); END IF;
 END LOOP;
 RETURN result;
END;
$terms$;
REVOKE ALL ON FUNCTION private.mobile_piece_search_terms_v1(text) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION private.mobile_piece_search_terms_v1(text) TO authenticated;
DO $patch$
DECLARE proc pg_catalog.pg_proc%ROWTYPE; saved jsonb; body text; definition text;
BEGIN
 SELECT * INTO STRICT proc FROM pg_proc WHERE oid='public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure;
 IF proc.proowner<>'postgres'::regrole OR proc.prosecdef OR proc.provolatile<>'s' OR proc.proparallel<>'u'
   OR proc.proisstrict OR proc.proretset OR proc.prokind<>'f' OR proc.prorettype<>'jsonb'::regtype
   OR proc.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql') OR proc.proargtypes::text<>'25 3802 23 23' OR proc.pronargdefaults<>4
   OR proc.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
   OR NOT has_function_privilege('authenticated',proc.oid,'EXECUTE')
   OR EXISTS(SELECT 1 FROM aclexplode(coalesce(proc.proacl,acldefault('f',proc.proowner))) a
    WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_METADATA_DRIFT'; END IF;
 IF md5(proc.prosrc)='649939a08cca640184c58bfb611aac8e' THEN RETURN; END IF;
 IF md5(proc.prosrc)<>'ac813594d2fcc4c9bf31167c6fc19af4' THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_SOURCE_DRIFT'; END IF;
 saved:=to_jsonb(proc)-'prosrc'; body:=proc.prosrc;
 IF length(body)-length(replace(body,$before_0$tokens:=CASE WHEN term='' THEN ARRAY[]::text[] ELSE regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+') END;$before_0$,''))<>length($before_0$tokens:=CASE WHEN term='' THEN ARRAY[]::text[] ELSE regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+') END;$before_0$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_0$tokens:=CASE WHEN term='' THEN ARRAY[]::text[] ELSE regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+') END;$before_0$,$after_0$tokens:=private.mobile_piece_search_terms_v1(term);$after_0$);
 IF length(body)-length(replace(body,$before_1$SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL SELECT private.mobile_piece_search_normalize_v1(f.value) FROM jsonb_each_text(filters) f WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token) ORDER BY char_length(token) DESC,token LIMIT 1;$before_1$,''))<>length($before_1$SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL SELECT private.mobile_piece_search_normalize_v1(f.value) FROM jsonb_each_text(filters) f WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token) ORDER BY char_length(token) DESC,token LIMIT 1;$before_1$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_1$SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL SELECT private.mobile_piece_search_normalize_v1(f.value) FROM jsonb_each_text(filters) f WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token) ORDER BY char_length(token) DESC,token LIMIT 1;$before_1$,$after_1$SELECT token INTO needle FROM (SELECT token FROM unnest(tokens) token UNION ALL
  SELECT cue.token FROM jsonb_each_text(filters) f
  CROSS JOIN LATERAL unnest(CASE WHEN f.key='traceability'
   THEN ARRAY[private.mobile_piece_search_normalize_v1(f.value)] ELSE private.mobile_piece_search_terms_v1(f.value) END) cue(token)
  WHERE f.key IN('lot','order','traceability','machining','name','customer','color','material')) necessary(token)
 ORDER BY char_length(token) DESC,token LIMIT 1;$after_1$);
 IF length(body)-length(replace(body,$before_2$filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));$before_2$,''))<>length($before_2$filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));$before_2$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_2$filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));$before_2$,$after_2$IF key<>'traceability' AND cardinality(private.mobile_piece_search_terms_v1(value#>>'{}'))=0 THEN
    RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_INVALID_FILTER' USING ERRCODE='22023';
   END IF;
   filters:=jsonb_set(filters,ARRAY[key],to_jsonb(btrim(value#>>'{}')));$after_2$);
 IF length(body)-length(replace(body,$before_3$ query_sql:=$mobile_query$ WITH$before_3$,''))<>length($before_3$ query_sql:=$mobile_query$ WITH$before_3$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_3$ query_sql:=$mobile_query$ WITH$before_3$,$after_3$ -- A true registered identifier always uses its original literal cue. Parsing
 -- human label syntax must never prevent an exact code, even if it has colons.
 IF exact_ids IS NOT NULL AND term<>'' THEN
  tokens:=regexp_split_to_array(private.mobile_piece_search_normalize_v1(term),'[[:space:]]+');
 END IF;
 IF cardinality(tokens)=0 AND filters='{}'::jsonb THEN
  RAISE EXCEPTION 'MOBILE_PIECE_SEARCH_EMPTY' USING ERRCODE='22023';
 END IF;
 query_sql:=$mobile_query$ WITH$after_3$);
 IF length(body)-length(replace(body,$before_4$CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) THEN 'piece_code' END,$before_4$,''))<>length($before_4$CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) THEN 'piece_code' END,$before_4$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_4$CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) THEN 'piece_code' END,$before_4$,$after_4$CASE WHEN upper(p.piece_code)=upper(nullif($5,'')) OR upper(p.piece_code)=upper(nullif($2->>'machining','')) THEN 'piece_code' END,$after_4$);
 IF length(body)-length(replace(body,$before_5$AND (NOT($2?'lot') OR strpos(p.lot_search,private.mobile_piece_search_normalize_v1($2->>'lot'))>0)$before_5$,''))<>length($before_5$AND (NOT($2?'lot') OR strpos(p.lot_search,private.mobile_piece_search_normalize_v1($2->>'lot'))>0)$before_5$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_5$AND (NOT($2?'lot') OR strpos(p.lot_search,private.mobile_piece_search_normalize_v1($2->>'lot'))>0)$before_5$,$after_5$AND (NOT($2?'lot') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'lot')) cue WHERE strpos(p.lot_search,cue)=0))$after_5$);
 IF length(body)-length(replace(body,$before_6$AND (NOT($2?'order') OR strpos(p.order_search,private.mobile_piece_search_normalize_v1($2->>'order'))>0)$before_6$,''))<>length($before_6$AND (NOT($2?'order') OR strpos(p.order_search,private.mobile_piece_search_normalize_v1($2->>'order'))>0)$before_6$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_6$AND (NOT($2?'order') OR strpos(p.order_search,private.mobile_piece_search_normalize_v1($2->>'order'))>0)$before_6$,$after_6$AND (NOT($2?'order') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'order')) cue WHERE strpos(p.order_search,cue)=0))$after_6$);
 IF length(body)-length(replace(body,$before_7$AND (NOT($2?'customer') OR strpos(p.customer_search,private.mobile_piece_search_normalize_v1($2->>'customer'))>0)$before_7$,''))<>length($before_7$AND (NOT($2?'customer') OR strpos(p.customer_search,private.mobile_piece_search_normalize_v1($2->>'customer'))>0)$before_7$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_7$AND (NOT($2?'customer') OR strpos(p.customer_search,private.mobile_piece_search_normalize_v1($2->>'customer'))>0)$before_7$,$after_7$AND (NOT($2?'customer') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'customer')) cue WHERE strpos(p.customer_search,cue)=0))$after_7$);
 IF length(body)-length(replace(body,$before_8$AND (NOT($2?'machining') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.machining_side_a,p.machining_side_b,p.machining_code)),private.mobile_piece_search_normalize_v1($2->>'machining'))>0)$before_8$,''))<>length($before_8$AND (NOT($2?'machining') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.machining_side_a,p.machining_side_b,p.machining_code)),private.mobile_piece_search_normalize_v1($2->>'machining'))>0)$before_8$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_8$AND (NOT($2?'machining') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.machining_side_a,p.machining_side_b,p.machining_code)),private.mobile_piece_search_normalize_v1($2->>'machining'))>0)$before_8$,$after_8$AND (NOT($2?'machining') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'machining')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_code,p.machining_side_a,p.machining_side_b,p.machining_code)),cue)=0))$after_8$);
 IF length(body)-length(replace(body,$before_9$AND (NOT($2?'name') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),private.mobile_piece_search_normalize_v1($2->>'name'))>0)$before_9$,''))<>length($before_9$AND (NOT($2?'name') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),private.mobile_piece_search_normalize_v1($2->>'name'))>0)$before_9$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_9$AND (NOT($2?'name') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),private.mobile_piece_search_normalize_v1($2->>'name'))>0)$before_9$,$after_9$AND (NOT($2?'name') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'name')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.piece_name,p.description)),cue)=0))$after_9$);
 IF length(body)-length(replace(body,$before_10$AND (NOT($2?'material') OR strpos(private.mobile_piece_search_normalize_v1(p.material),private.mobile_piece_search_normalize_v1($2->>'material'))>0)$before_10$,''))<>length($before_10$AND (NOT($2?'material') OR strpos(private.mobile_piece_search_normalize_v1(p.material),private.mobile_piece_search_normalize_v1($2->>'material'))>0)$before_10$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_10$AND (NOT($2?'material') OR strpos(private.mobile_piece_search_normalize_v1(p.material),private.mobile_piece_search_normalize_v1($2->>'material'))>0)$before_10$,$after_10$AND (NOT($2?'material') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'material')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.material),cue)=0))$after_10$);
 IF length(body)-length(replace(body,$before_11$AND (NOT($2?'color') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),private.mobile_piece_search_normalize_v1($2->>'color'))>0)$before_11$,''))<>length($before_11$AND (NOT($2?'color') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),private.mobile_piece_search_normalize_v1($2->>'color'))>0)$before_11$) THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_PATCH_ANCHOR'; END IF;
 body:=replace(body,$before_11$AND (NOT($2?'color') OR strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),private.mobile_piece_search_normalize_v1($2->>'color'))>0)$before_11$,$after_11$AND (NOT($2?'color') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'color')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(concat_ws(' ',p.color,p.material)),cue)=0))$after_11$);
 IF md5(body)<>'649939a08cca640184c58bfb611aac8e' THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_TARGET_DRIFT'; END IF;
 definition:=pg_get_functiondef(proc.oid);
 IF strpos(definition,'$function$'||proc.prosrc||'$function$')=0 THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_DEFINITION_DRIFT'; END IF;
 EXECUTE replace(definition,'$function$'||proc.prosrc||'$function$','$function$'||body||'$function$');
 IF (SELECT md5(p.prosrc)<>'649939a08cca640184c58bfb611aac8e' OR (to_jsonb(p)-'prosrc') IS DISTINCT FROM saved FROM pg_proc p WHERE oid=proc.oid)
 THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_VERIFICATION_FAILED'; END IF;
END $patch$;
DO $postflight$ BEGIN
 IF NOT coalesce((SELECT p.proowner='postgres'::regrole AND NOT p.prosecdef AND p.provolatile='i' AND p.proparallel='s'
  AND NOT p.proisstrict AND NOT p.proretset AND p.prokind='f' AND p.prolang=(SELECT oid FROM pg_language WHERE lanname='plpgsql') AND p.prorettype='text[]'::regtype AND p.proargtypes::text='25'
  AND p.proconfig=ARRAY['search_path=pg_catalog']::text[] AND md5(p.prosrc)='9ac2be2f1e101d0615ef131695611ab3'
  AND has_function_privilege('authenticated',p.oid,'EXECUTE')
  AND NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
   WHERE a.grantee NOT IN('postgres'::regrole,'authenticated'::regrole) OR a.privilege_type<>'EXECUTE' OR a.is_grantable) FROM pg_proc p WHERE oid=to_regprocedure('private.mobile_piece_search_terms_v1(text)')),false)
 THEN RAISE EXCEPTION 'MOBILE_SEARCH_TERMS_HELPER_DRIFT'; END IF;
END $postflight$;
NOTIFY pgrst,'reload schema';
COMMIT;
