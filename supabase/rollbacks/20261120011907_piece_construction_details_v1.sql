BEGIN;
SET LOCAL lock_timeout='5s';
SET LOCAL statement_timeout='120s';
DO $route_rollback$
DECLARE definition text:=pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure);
BEGIN
 EXECUTE replace(definition,$after$    -- Travessas Maranelo follow AA even when the physical label O is absent.
    IF v_no_physical_barcode
      AND lower(v_piece_name) ~ '(^|[^a-z0-9_])travessas?([^a-z0-9_]|$)'
      AND lower(v_piece_name) ~ '(^|[^a-z0-9_])maranell?os?([^a-z0-9_]|$)' THEN
      v_routed_without_label := true;
    END IF;
    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = ''$after$,$before$    IF v_routed_without_label THEN
      IF nullif(trim(v_row->>'pieceCode'),'') IS NULL OR v_route = ''$before$);
END $route_rollback$;
DROP FUNCTION IF EXISTS public.get_piece_construction_rows_v1(uuid,text,text,text);
DROP FUNCTION IF EXISTS private.get_piece_construction_rows_v1(uuid,text,text,text);
CREATE OR REPLACE FUNCTION private.consultation_features_v2(p jsonb)
 RETURNS TABLE(categories text[], quantity numeric, state text, needs_review boolean, invalid_quantity boolean)
 LANGUAGE plpgsql
 IMMUTABLE PARALLEL SAFE
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE txt text:=private.consultation_fold_v2(coalesce(p->>'piece_name','')||' '||coalesce(p->>'description',''));
 mat text:=private.consultation_fold_v2(p->>'material'); item record; required text[]; completed text[];
BEGIN
 categories:='{}'; needs_review:=false;
 FOR item IN SELECT * FROM (VALUES
 ('tamburato','\mtamburato\M'),('sorrento','\msorrento\M'),('pivotante','\mpivotantes?\M'),
 ('mao_francesa','\mmao[\s-]+francesa\M'),('mao_amiga','\mmao[\s-]+amiga\M'),('gallardo','\mgallardos?\M'),
 ('maranello','\mmaranell?os?\M'),('regua','\mreguas?\M'),('paileo','\mpaileos?\M'),('painel_edi','(^|[^a-z0-9])(paine(l|is)|paileos?)([^a-z0-9].*)?[^a-z0-9]edi(t|tave(l|is))?([^a-z0-9]|$)'),('filete_miranda','\mfiletes?\M.*\mmiranda\M')) rules(code,pattern) LOOP
  IF txt~item.pattern THEN categories:=array_append(categories,item.code);
  ELSIF mat~item.pattern THEN needs_review:=true; END IF;
 END LOOP;
 IF 'painel_edi'=ANY(categories) THEN categories:=array_remove(categories,'paileo'); END IF;
 IF coalesce((p->>'manual_joinery')::boolean,false) OR coalesce((p->>'requires_joinery')::boolean,false)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s WHERE private.consultation_step_v2(s)='joinery')
 OR private.consultation_step_v2(p->>'current_stage')='joinery'
 OR categories && ARRAY['tamburato','sorrento','pivotante','mao_francesa','gallardo','maranello','regua','paileo','painel_edi']
 THEN categories:=array_append(categories,'joinery'); END IF;
 IF coalesce((p->>'length')::numeric,0)<=0 OR coalesce((p->>'width')::numeric,0)<=0 THEN needs_review:=true; END IF;
 IF coalesce((p->>'length')::numeric,0)>1200 AND coalesce((p->>'width')::numeric,0)>1200 THEN
  IF txt~'\m(painel|paineis)\M' THEN categories:=array_append(categories,'painel_grande');
  ELSE
   IF cardinality(array_remove(categories,'joinery'))=0 THEN needs_review:=true; END IF;
   categories:=array_append(categories,'dimensao_especial');
  END IF;
 END IF;
 IF categories @> ARRAY['paileo','painel_edi'] OR btrim(txt)='' THEN needs_review:=true; END IF;
 invalid_quantity:=coalesce((p->>'quantity')::numeric,0)<=0;
 quantity:=greatest(coalesce((p->>'quantity')::numeric,0),0);
 SELECT coalesce(array_agg(DISTINCT step) FILTER(WHERE step<>'' AND step NOT IN('packaging','shipping')),'{}')
 INTO required FROM (SELECT private.consultation_step_v2(s) step FROM jsonb_array_elements_text(coalesce(nullif(p->'route_steps','null'),'[]')) s) v;
 SELECT coalesce(array_agg(private.consultation_step_v2(s)),'{}') INTO completed FROM jsonb_array_elements_text(coalesce(nullif(p->'completed_steps','null'),'[]')) s;
 state:=CASE WHEN coalesce((p->>'is_documented_missing')::boolean,false) THEN 'pending'
  WHEN coalesce((p->>'is_blocked')::boolean,false) THEN 'blocked'
  WHEN cardinality(required)=0 THEN 'unknown' WHEN required<@completed THEN 'completed' ELSE 'pending' END;
 IF coalesce((p->>'is_documented_missing')::boolean,false) IS NOT TRUE THEN needs_review:=needs_review OR state='unknown' OR invalid_quantity; END IF;
 RETURN NEXT;
END $function$;

UPDATE private.consultation_piece_features_v2 c SET categories=f.categories FROM public.production_pieces p CROSS JOIN LATERAL private.consultation_features_v2(to_jsonb(p)) f WHERE p.id=c.piece_id AND private.consultation_fold_v2(coalesce(p.piece_name,'')||' '||coalesce(p.description,''))~'travessa.*maranell?o|maranell?o.*travessa' AND c.categories IS DISTINCT FROM f.categories;
UPDATE private.consultation_source_features_v2 s SET categories=(SELECT f.categories FROM private.consultation_features_v2(s.body) f) WHERE private.consultation_fold_v2(coalesce(s.body->>'piece_name','')||' '||coalesce(s.body->>'description',''))~'travessa.*maranell?o|maranell?o.*travessa' AND s.categories IS DISTINCT FROM (SELECT f.categories FROM private.consultation_features_v2(s.body) f);
SELECT private.bump_consultation_revision_v2('authority','00000000-0000-0000-0000-000000000000');
NOTIFY pgrst,'reload schema';
COMMIT;

