-- Programs come from P/Q. Product N and physical O/Y identifiers are immutable.
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.production_pieces
  ADD COLUMN IF NOT EXISTS machining_side_a text,
  ADD COLUMN IF NOT EXISTS machining_side_b text,
  ADD COLUMN IF NOT EXISTS machining_code text,
  ADD COLUMN IF NOT EXISTS machining_source text;

CREATE OR REPLACE FUNCTION private.pcp_machining_payload_v1(p_payload jsonb, p_cells jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = 'pg_catalog' AS $fn$
DECLARE cells jsonb := coalesce(p_cells, p_payload->'raw_cells'); a text; b text;
BEGIN
  IF jsonb_typeof(cells) IS DISTINCT FROM 'array' OR jsonb_array_length(cells) < 29 THEN RETURN p_payload; END IF;
  a := nullif(btrim(cells->>15),''); b := nullif(btrim(cells->>16),'');
  RETURN coalesce(p_payload,'{}'::jsonb) || jsonb_build_object(
    'pieceCode',coalesce(nullif(btrim(cells->>13),''),p_payload->>'pieceCode'),
    'machiningSideA',coalesce(a,''),'machiningSideB',coalesce(b,''),
    'machiningCode',coalesce(a,b,''),'machiningSource','pcp:P/Q');
END $fn$;

-- Preserve original field values for an auditable, scoped reversal.
CREATE TABLE IF NOT EXISTS private.pcp_machining_repair_v1 (
  entity text NOT NULL, resource_id uuid NOT NULL, batch_id uuid,
  before_state jsonb NOT NULL, after_state jsonb NOT NULL,
  repaired_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(entity,resource_id)
);
ALTER TABLE private.pcp_machining_repair_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.pcp_machining_repair_v1 FROM PUBLIC,anon,authenticated;

DO $views$
DECLARE target text; definition text; options text;
BEGIN
  FOREACH target IN ARRAY ARRAY['sector_workspace.production_pieces','public.ws_data_production_pieces'] LOOP
    definition := pg_get_viewdef(target::regclass,true);
    SELECT array_to_string(reloptions,',') INTO options FROM pg_class WHERE oid=target::regclass;
    IF position('machining_side_a' in definition) = 0 THEN
      IF position(E'\n   FROM' in definition) = 0 THEN RAISE EXCEPTION 'Unexpected piece view: %',target; END IF;
      definition := replace(definition,E'\n   FROM',E',\n    machining_side_a,\n    machining_side_b,\n    machining_code,\n    machining_source\n   FROM');
      -- View replacement retains ACLs but requires explicitly retaining options.
      EXECUTE 'CREATE OR REPLACE VIEW ' || target || CASE WHEN options IS NULL THEN '' ELSE ' WITH (' || options || ')' END || ' AS ' || definition;
    END IF;
  END LOOP;
END $views$;

DO $repair$
DECLARE before_digest text; after_digest text; previous_refresh text;
BEGIN
  SELECT md5(string_agg((to_jsonb(p)-ARRAY['updated_at','machining_side_a','machining_side_b','machining_code','machining_source'])::text,'' ORDER BY p.id))
    INTO before_digest FROM public.production_pieces p;
  previous_refresh := current_setting('acprod.collection_v3_projection_cache',true);
  -- Only program metadata changes; avoid one KPI refresh job for every piece.
  PERFORM set_config('acprod.collection_v3_projection_cache','on',true);

  INSERT INTO private.pcp_machining_repair_v1(entity,resource_id,batch_id,before_state,after_state)
  SELECT 'pcp_import_rows',r.id,r.batch_id,
    (SELECT coalesce(jsonb_object_agg(key,value),'{}'::jsonb) FROM jsonb_each(r.normalized_payload)
     WHERE key IN ('pieceCode','machiningCode','machiningSideA','machiningSideB','machiningSource')),
    (SELECT jsonb_object_agg(key,value) FROM jsonb_each(private.pcp_machining_payload_v1(r.normalized_payload,r.raw_cells))
     WHERE key IN ('pieceCode','machiningCode','machiningSideA','machiningSideB','machiningSource'))
  FROM public.pcp_import_rows r
  WHERE jsonb_typeof(r.raw_cells)='array' AND jsonb_array_length(r.raw_cells)>=29
    AND r.normalized_payload IS DISTINCT FROM private.pcp_machining_payload_v1(r.normalized_payload,r.raw_cells)
  ON CONFLICT DO NOTHING;

  UPDATE public.pcp_import_rows r
  SET normalized_payload=private.pcp_machining_payload_v1(r.normalized_payload,r.raw_cells),
      row_hash=md5(r.batch_id::text || ':' || private.pcp_machining_payload_v1(r.normalized_payload,r.raw_cells)::text)
  WHERE jsonb_typeof(r.raw_cells)='array' AND jsonb_array_length(r.raw_cells)>=29
    AND r.normalized_payload IS DISTINCT FROM private.pcp_machining_payload_v1(r.normalized_payload,r.raw_cells);

  IF EXISTS (SELECT 1 FROM public.pcp_import_rows WHERE validation_status='valid'
    GROUP BY batch_id,barcode_normalized HAVING count(*)>1) THEN
    RAISE EXCEPTION 'Ambiguous PCP source: reconcile duplicate origins first';
  END IF;

  INSERT INTO private.pcp_machining_repair_v1(entity,resource_id,batch_id,before_state,after_state)
  SELECT 'production_pieces',p.id,p.pcp_import_batch_id,
    jsonb_build_object('machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_code',p.machining_code,'machining_source',p.machining_source),
    jsonb_build_object('machining_side_a',nullif(btrim(r.raw_cells->>15),''),'machining_side_b',nullif(btrim(r.raw_cells->>16),''),
      'machining_code',coalesce(nullif(btrim(r.raw_cells->>15),''),nullif(btrim(r.raw_cells->>16),'')),'machining_source','pcp:P/Q')
  FROM public.production_pieces p JOIN public.pcp_import_rows r
    ON r.batch_id=p.pcp_import_batch_id AND r.barcode_normalized=p.traceability_code
  WHERE r.validation_status='valid' AND jsonb_typeof(r.raw_cells)='array' AND jsonb_array_length(r.raw_cells)>=29
    AND (p.machining_side_a,p.machining_side_b,p.machining_source) IS DISTINCT FROM
      (nullif(btrim(r.raw_cells->>15),''),nullif(btrim(r.raw_cells->>16),''),'pcp:P/Q'::text)
  ON CONFLICT DO NOTHING;

  UPDATE public.production_pieces p SET machining_side_a=nullif(btrim(r.raw_cells->>15),''),
    machining_side_b=nullif(btrim(r.raw_cells->>16),''),
    machining_code=coalesce(nullif(btrim(r.raw_cells->>15),''),nullif(btrim(r.raw_cells->>16),'')),machining_source='pcp:P/Q'
  FROM public.pcp_import_rows r
  WHERE r.batch_id=p.pcp_import_batch_id AND r.barcode_normalized=p.traceability_code AND r.validation_status='valid'
    AND jsonb_typeof(r.raw_cells)='array' AND jsonb_array_length(r.raw_cells)>=29
    AND (p.machining_side_a,p.machining_side_b,p.machining_code,p.machining_source) IS DISTINCT FROM
      (nullif(btrim(r.raw_cells->>15),''),nullif(btrim(r.raw_cells->>16),''),
       coalesce(nullif(btrim(r.raw_cells->>15),''),nullif(btrim(r.raw_cells->>16),'')),'pcp:P/Q'::text);

  WITH RECURSIVE family AS (
    SELECT id,pcp_import_batch_id,machining_side_a,machining_side_b,machining_code,machining_source,ARRAY[id] path
    FROM public.production_pieces WHERE original_piece_id IS NULL AND machining_source='pcp:P/Q'
    UNION ALL
    SELECT p.id,p.pcp_import_batch_id,f.machining_side_a,f.machining_side_b,f.machining_code,f.machining_source,f.path||p.id
    FROM public.production_pieces p JOIN family f ON p.original_piece_id=f.id WHERE NOT p.id=ANY(f.path)
  )
  INSERT INTO private.pcp_machining_repair_v1(entity,resource_id,batch_id,before_state,after_state)
  SELECT 'production_pieces',p.id,p.pcp_import_batch_id,
    jsonb_build_object('machining_side_a',p.machining_side_a,'machining_side_b',p.machining_side_b,'machining_code',p.machining_code,'machining_source',p.machining_source),
    jsonb_build_object('machining_side_a',f.machining_side_a,'machining_side_b',f.machining_side_b,'machining_code',f.machining_code,'machining_source',f.machining_source)
  FROM family f JOIN public.production_pieces p ON p.id=f.id WHERE cardinality(f.path)>1
    AND (p.machining_side_a,p.machining_side_b,p.machining_code,p.machining_source) IS DISTINCT FROM
        (f.machining_side_a,f.machining_side_b,f.machining_code,f.machining_source)
  ON CONFLICT DO NOTHING;

  UPDATE public.production_pieces p SET machining_side_a=a.after_state->>'machining_side_a',
    machining_side_b=a.after_state->>'machining_side_b',machining_code=a.after_state->>'machining_code',machining_source=a.after_state->>'machining_source'
  FROM private.pcp_machining_repair_v1 a WHERE a.entity='production_pieces' AND a.resource_id=p.id AND p.original_piece_id IS NOT NULL
    AND (p.machining_side_a,p.machining_side_b,p.machining_code,p.machining_source) IS DISTINCT FROM
        (a.after_state->>'machining_side_a',a.after_state->>'machining_side_b',a.after_state->>'machining_code',a.after_state->>'machining_source');

  SELECT md5(string_agg((to_jsonb(p)-ARRAY['updated_at','machining_side_a','machining_side_b','machining_code','machining_source'])::text,'' ORDER BY p.id))
    INTO after_digest FROM public.production_pieces p;
  IF before_digest IS DISTINCT FROM after_digest THEN RAISE EXCEPTION 'A program repair changed production or traceability data'; END IF;
  PERFORM set_config('acprod.collection_v3_projection_cache',coalesce(previous_refresh,''),true);
END $repair$;

CREATE OR REPLACE FUNCTION private.pcp_machining_ledger_guard_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='pg_catalog' AS $fn$
BEGIN
  NEW.normalized_payload := private.pcp_machining_payload_v1(NEW.normalized_payload,NEW.raw_cells);
  NEW.row_hash := md5(NEW.batch_id::text || ':' || NEW.normalized_payload::text);
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS pcp_machining_ledger_guard_v1 ON public.pcp_import_rows;
CREATE TRIGGER pcp_machining_ledger_guard_v1 BEFORE INSERT OR UPDATE OF raw_cells,normalized_payload ON public.pcp_import_rows
FOR EACH ROW EXECUTE FUNCTION private.pcp_machining_ledger_guard_v1();

CREATE OR REPLACE FUNCTION private.pcp_machining_piece_guard_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='pg_catalog' AS $fn$
DECLARE parent record; origin record; normalized jsonb;
BEGIN
  IF NEW.original_piece_id IS NOT NULL AND NEW.original_piece_id<>NEW.id THEN
    SELECT machining_side_a,machining_side_b,machining_source INTO parent FROM public.production_pieces WHERE id=NEW.original_piece_id;
    IF FOUND THEN
      NEW.machining_side_a:=parent.machining_side_a; NEW.machining_side_b:=parent.machining_side_b; NEW.machining_source:=parent.machining_source;
      NEW.machining_code:=coalesce(nullif(btrim(NEW.machining_side_a),''),nullif(btrim(NEW.machining_side_b),''));
      RETURN NEW;
    END IF;
  END IF;
  IF NEW.pcp_import_batch_id IS NOT NULL THEN
    BEGIN
      SELECT raw_cells,normalized_payload INTO STRICT origin FROM public.pcp_import_rows
      WHERE batch_id=NEW.pcp_import_batch_id AND barcode_normalized IN (NEW.traceability_code,NEW.piece_uid) AND validation_status='valid';
      normalized:=private.pcp_machining_payload_v1(origin.normalized_payload,origin.raw_cells);
      NEW.machining_side_a:=nullif(btrim(normalized->>'machiningSideA'),'');
      NEW.machining_side_b:=nullif(btrim(normalized->>'machiningSideB'),'');
      NEW.machining_source:=coalesce(normalized->>'machiningSource','not_informed');
    EXCEPTION
      WHEN no_data_found THEN NEW.machining_side_a:=NULL;NEW.machining_side_b:=NULL;NEW.machining_source:='not_informed';
      WHEN too_many_rows THEN RAISE EXCEPTION 'Mais de uma origem PCP para o código %',NEW.traceability_code USING ERRCODE='21000';
    END;
  END IF;
  NEW.machining_side_a:=nullif(btrim(NEW.machining_side_a),''); NEW.machining_side_b:=nullif(btrim(NEW.machining_side_b),'');
  NEW.machining_code:=coalesce(NEW.machining_side_a,NEW.machining_side_b);
  RETURN NEW;
END $fn$;
DROP TRIGGER IF EXISTS pcp_machining_piece_guard_v1 ON public.production_pieces;
CREATE TRIGGER pcp_machining_piece_guard_v1 BEFORE INSERT OR UPDATE OF pcp_import_batch_id,traceability_code,piece_uid,original_piece_id,machining_side_a,machining_side_b,machining_code,machining_source
ON public.production_pieces FOR EACH ROW EXECUTE FUNCTION private.pcp_machining_piece_guard_v1();

CREATE OR REPLACE FUNCTION private.pcp_machining_source_sync_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='pg_catalog' AS $fn$
BEGIN
  UPDATE public.production_pieces p SET machining_side_a=nullif(NEW.normalized_payload->>'machiningSideA',''),
    machining_side_b=nullif(NEW.normalized_payload->>'machiningSideB',''),machining_source=NEW.normalized_payload->>'machiningSource'
  WHERE p.pcp_import_batch_id=NEW.batch_id AND p.traceability_code=NEW.barcode_normalized AND NEW.validation_status='valid'
    AND (p.machining_side_a,p.machining_side_b,p.machining_source) IS DISTINCT FROM
        (nullif(NEW.normalized_payload->>'machiningSideA',''),nullif(NEW.normalized_payload->>'machiningSideB',''),NEW.normalized_payload->>'machiningSource');
  RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS pcp_machining_source_sync_v1 ON public.pcp_import_rows;
CREATE TRIGGER pcp_machining_source_sync_v1 AFTER INSERT OR UPDATE OF raw_cells,normalized_payload ON public.pcp_import_rows
FOR EACH ROW EXECUTE FUNCTION private.pcp_machining_source_sync_v1();

CREATE OR REPLACE FUNCTION private.pcp_machining_replacement_sync_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path='pg_catalog' AS $fn$
BEGIN
  UPDATE public.production_pieces p SET machining_side_a=NEW.machining_side_a,machining_side_b=NEW.machining_side_b,machining_source=NEW.machining_source
  WHERE p.original_piece_id=NEW.id AND p.id<>NEW.id
    AND (p.machining_side_a,p.machining_side_b,p.machining_source) IS DISTINCT FROM (NEW.machining_side_a,NEW.machining_side_b,NEW.machining_source);
  RETURN NULL;
END $fn$;
DROP TRIGGER IF EXISTS pcp_machining_replacement_sync_v1 ON public.production_pieces;
CREATE TRIGGER pcp_machining_replacement_sync_v1 AFTER UPDATE ON public.production_pieces
FOR EACH ROW WHEN ((OLD.machining_side_a,OLD.machining_side_b,OLD.machining_source) IS DISTINCT FROM (NEW.machining_side_a,NEW.machining_side_b,NEW.machining_source))
EXECUTE FUNCTION private.pcp_machining_replacement_sync_v1();

DO $constraint$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conrelid='public.production_pieces'::regclass AND conname='production_piece_machining_consistent_v1') THEN
    ALTER TABLE public.production_pieces ADD CONSTRAINT production_piece_machining_consistent_v1
      CHECK (machining_code IS NOT DISTINCT FROM coalesce(nullif(btrim(machining_side_a),''),nullif(btrim(machining_side_b),'')));
  END IF;
END $constraint$;

DO $rpc$
DECLARE definition text; signature regprocedure := 'public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure;
  anchor text := 'FOR v_row IN SELECT value FROM jsonb_array_elements(p_rows) LOOP';
BEGIN
  definition := pg_get_functiondef(signature);
  IF position('private.pcp_machining_payload_v1(v_row)' in definition)=0 THEN
    IF position(anchor in definition)=0 THEN RAISE EXCEPTION 'Unexpected import RPC'; END IF;
    definition := replace(definition,anchor,anchor || E'\n    v_row := private.pcp_machining_payload_v1(v_row);');
    definition := replace(definition,'código de usinagem (N)','código da peça (N)');
    EXECUTE definition;
  END IF;
  -- External CSV Item is N, not a program. Keep its existing matching semantics.
  signature := to_regprocedure('public.get_external_packaging_resolution_v1(uuid,integer)');
  IF signature IS NOT NULL THEN
    definition := pg_get_functiondef(signature);
    IF position('''machining_code'',r.piece_code' in definition)>0 THEN
      definition := replace(definition,'''machining_code'',r.piece_code',
        '''item_code'',r.piece_code,''machining_code'',r.machining_code,''machining_side_a'',r.machining_side_a,''machining_side_b'',r.machining_side_b');
      EXECUTE definition;
    END IF;
  END IF;
  signature := to_regprocedure('public.search_replacement_orders_by_name_v1(text,boolean)');
  IF signature IS NOT NULL THEN
    definition := pg_get_functiondef(signature);
    IF position('piece.machining_side_b' in definition)=0 THEN
      IF position('OR upper(piece.piece_code)=upper(btrim(p_search))' in definition)=0 THEN RAISE EXCEPTION 'Unexpected replacement search'; END IF;
      definition := replace(definition,'OR upper(piece.piece_code)=upper(btrim(p_search))',
        'OR upper(piece.piece_code)=upper(btrim(p_search)) OR upper(piece.machining_side_a)=upper(btrim(p_search)) OR upper(piece.machining_side_b)=upper(btrim(p_search))');
      EXECUTE definition;
    END IF;
  END IF;
  signature := to_regprocedure('private.external_packaging_specification(uuid,uuid)');
  IF signature IS NOT NULL THEN
    definition := pg_get_functiondef(signature);
    IF position('r.machining_side_b' in definition)=0 THEN
      IF position('''program'',upper(btrim(r.module_name))' in definition)=0 THEN RAISE EXCEPTION 'Unexpected external specification'; END IF;
      definition := replace(definition,'''program'',upper(btrim(r.module_name))',
        '''program'',upper(btrim(r.machining_side_a)),''program_b'',upper(btrim(r.machining_side_b))');
      definition := replace(definition,'''program'',origin.normalized_payload->>''moduleName''',
        '''program'',origin.normalized_payload->>''machiningSideA'',''program_b'',origin.normalized_payload->>''machiningSideB''');
      EXECUTE definition;
    END IF;
  END IF;
END $rpc$;

UPDATE public.pcp_mapping_profiles SET columns_mapping=columns_mapping ||
  jsonb_build_object('machiningSideA',15,'machiningSideB',16,'machiningCode',15)
WHERE profile_name='pcp_promob_semicolon_v2';

REVOKE ALL ON FUNCTION private.pcp_machining_payload_v1(jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.pcp_machining_payload_v1(jsonb,jsonb) TO authenticated,service_role;
NOTIFY pgrst,'reload schema';
