-- One initial authorized composition scan supplies both summary and first IDs.
-- The canonical summary, missing reader, DTO, revision and RLS contracts remain.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='20s';
DO $initial_guard$
DECLARE item record;p pg_catalog.pg_proc;
BEGIN
 FOR item IN SELECT * FROM (VALUES
 ('private.consultation_initial_all_v2(text,uuid,integer)','47800c054ffbea879d43a47f8ca63f64'),
 ('public.get_order_consultation_initial_v2(text,uuid,integer,integer)','fca7ce0003e1229c3890a490a1bc6440')
 ) expected(identity,source_md5) LOOP
 SELECT * INTO p FROM pg_proc WHERE oid=to_regprocedure(item.identity);
 IF FOUND AND (md5(p.prosrc) IS DISTINCT FROM item.source_md5 OR pg_get_userbyid(p.proowner)<>'postgres'
 OR p.prosecdef OR p.provolatile<>'s' OR p.proconfig IS DISTINCT FROM ARRAY['search_path=pg_catalog']::text[]
 OR (p.proacl::text IS DISTINCT FROM '{postgres=X/postgres,authenticated=X/postgres}' AND p.proacl::text IS DISTINCT FROM '{postgres=X/postgres}')
 OR p.prorettype<>'jsonb'::regtype OR p.proretset OR p.prolang<>(SELECT oid FROM pg_language WHERE lanname='plpgsql'))
 THEN RAISE EXCEPTION 'CONSULTATION_INITIAL_CONTRACT_DRIFT: %',item.identity; END IF;
 END LOOP;
END $initial_guard$;

CREATE OR REPLACE FUNCTION private.consultation_initial_all_v2(p_kind text,p_target_id uuid,p_limit integer) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $initial_all$
DECLARE result jsonb;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 WITH features AS MATERIALIZED (
  SELECT c.piece_id,c.is_replacement replacement,c.categories,c.quantity,c.state,c.needs_review,c.invalid_quantity
  FROM private.consultation_authorized_features_v2(p_kind,p_target_id) c
 ), populations AS (SELECT false replacement UNION ALL SELECT true),
 all_summary(data) AS (SELECT jsonb_object_agg(CASE WHEN pop.replacement THEN 'replacement' ELSE 'original' END,
 jsonb_build_object('quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement),0),
 'records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement),
 'special_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0),0),
 'special_pending_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement AND cardinality(f.categories)>0 AND f.state<>'completed'),0),
 'review_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.needs_review),
 'invalid_quantity_records',(SELECT count(*) FROM features f WHERE f.replacement=pop.replacement AND f.invalid_quantity),
 'original_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0),
 'replacement_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement),0),
 'categories',(SELECT jsonb_object_agg(code,coalesce((SELECT sum(f.quantity) FROM features f WHERE f.replacement=pop.replacement
  AND (code=ANY(f.categories) OR code='large' AND f.categories&&ARRAY['painel_grande','dimensao_especial'])),0))
  FROM unnest(ARRAY['tamburato','sorrento','pivotante','gallardo','maranello','regua','paileo','painel_edi','mao_amiga','large','joinery']) code)))
 FROM populations pop),
 page_ids AS MATERIALIZED (
  SELECT f.piece_id FROM features f WHERE NOT f.replacement ORDER BY f.piece_id LIMIT p_limit+1
 ), page AS MATERIALIZED (
  SELECT p.piece_id,p.body FROM private.consultation_physical_rows_v2(p_kind,p_target_id,
   coalesce((SELECT array_agg(wanted.piece_id) FROM page_ids wanted),'{}'::uuid[])) p
 ), numbered AS (SELECT *,row_number() OVER(ORDER BY piece_id) pos FROM page)
 SELECT jsonb_build_object('summary_by_population',(SELECT data FROM all_summary),
 'page',jsonb_build_object('rows',coalesce(jsonb_agg(body ORDER BY piece_id) FILTER(WHERE pos<=p_limit),'[]'),
 'has_more',count(*)>p_limit,'next_after',CASE WHEN count(*)>p_limit THEN (array_agg(piece_id ORDER BY piece_id) FILTER(WHERE pos<=p_limit))[p_limit] END,
 'filtered_records',(SELECT count(*) FROM features f WHERE NOT f.replacement),
 'filtered_quantity',coalesce((SELECT sum(f.quantity) FROM features f WHERE NOT f.replacement),0)))
 INTO result FROM numbered;
 RETURN result;
END
$initial_all$;
CREATE OR REPLACE FUNCTION public.get_order_consultation_initial_v2(p_kind text,p_target_id uuid,p_limit integer DEFAULT 50,p_missing_limit integer DEFAULT 3) RETURNS jsonb
 LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $initial$
DECLARE context jsonb;version jsonb;official jsonb;missing jsonb;denied boolean:=false;
 all_summary jsonb;combined jsonb;initial_page jsonb;use_missing boolean:=false;
BEGIN
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_missing_limit IS NULL OR p_missing_limit NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'CONSULTATION_PAGE_INVALID' USING errcode='22023'; END IF;
 context:=private.consultation_context_v2(p_kind,p_target_id);
 version:=public.get_order_consultation_revision_v2(p_kind,p_target_id);
 IF context IS NULL THEN RETURN version||jsonb_build_object('initial_missing',false,'initial_page',NULL);END IF;
 IF p_kind='general_lot' THEN
  BEGIN
   official:=private.consultation_official_info_v2(p_target_id);
   IF official IS NOT NULL THEN
    missing:=private.consultation_summary_v2(p_kind,p_target_id,true);
    IF (missing->'original'->>'records')::bigint IS DISTINCT FROM (official->>'source_item_count')::bigint
     OR (missing->'original'->>'quantity')::numeric IS DISTINCT FROM (official->>'source_quantity_total')::numeric
    THEN RAISE EXCEPTION 'CONSULTATION_MISSING_SOURCE_INCOMPLETE' USING errcode='22023'; END IF;
    use_missing:=true;
   END IF;
  EXCEPTION WHEN insufficient_privilege THEN denied:=true;
  END;
 END IF;
 IF use_missing THEN
  all_summary:=private.consultation_summary_v2(p_kind,p_target_id,false);
  initial_page:=public.list_order_consultation_missing_v2(p_target_id,version->>'revision',NULL,p_missing_limit,'{}',false);
  initial_page:=initial_page||jsonb_build_object('filtered_records',missing->'original'->'records','filtered_quantity',missing->'original'->'quantity');
 ELSE
  combined:=private.consultation_initial_all_v2(p_kind,p_target_id,p_limit);
  all_summary:=combined->'summary_by_population';
  initial_page:=version||(combined->'page');
 END IF;
 IF initial_page->>'revision' IS DISTINCT FROM version->>'revision'
 OR initial_page->>'sector_id' IS DISTINCT FROM version->>'sector_id'
 THEN RAISE EXCEPTION 'CONSULTATION_REVISION_CHANGED' USING errcode='40001'; END IF;
 RETURN version||jsonb_build_object('as_of',statement_timestamp(),'context',context,
 'summary_by_population',all_summary,'missing_summary_by_population',missing,
 'documented_missing_quantity',coalesce((context->'record'->>'documented_missing_parts')::bigint,0),
 'official_import',official,'missing_access_denied',denied,
 'initial_missing',use_missing,'initial_page',initial_page);
END
$initial$;
REVOKE ALL ON FUNCTION private.consultation_initial_all_v2(text,uuid,integer),public.get_order_consultation_initial_v2(text,uuid,integer,integer) FROM PUBLIC,anon,authenticated,service_role;
GRANT EXECUTE ON FUNCTION private.consultation_initial_all_v2(text,uuid,integer),public.get_order_consultation_initial_v2(text,uuid,integer,integer) TO authenticated;
COMMIT;
