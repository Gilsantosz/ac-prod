-- Run only in capacity-test / an isolated database after the fidelity V2 migration.
-- Synthetic source metadata is intentional: this verifies the RPC/index transaction,
-- not an industrial-file upload or server-side parsing benchmark. Nothing commits.
BEGIN;
SET LOCAL statement_timeout='35s';
SET LOCAL lock_timeout='3s';

CREATE FUNCTION pg_temp.fidelity_ref(p_batch uuid,p_path text,p_hash text,p_analysis jsonb,
 p_kind text DEFAULT 'machining',p_finish boolean DEFAULT true) RETURNS jsonb
LANGUAGE plpgsql AS $$
DECLARE f jsonb;
BEGIN
 f:=public.piece_technical_workspace_v1('reserve',jsonb_build_object('batch_id',p_batch,
  'relative_path',p_path,'original_name',regexp_replace(p_path,'^.*/',''),'kind',p_kind,
  'mime',CASE WHEN p_kind='texture' THEN 'image/png' ELSE 'application/json' END,
  'byte_size',128,'sha256',p_hash));
 INSERT INTO storage.objects(bucket_id,name,metadata)
 VALUES(f->>'bucket_id',f->>'storage_path','{"size":128,"mimetype":"application/octet-stream"}');
 IF p_finish THEN
  PERFORM public.piece_technical_workspace_v1('finish',jsonb_build_object('file_id',f->'id','analysis',p_analysis));
 END IF;
 RETURN f;
END $$;

DO $test$
DECLARE
 actor uuid:=gen_random_uuid(); sector uuid:=gen_random_uuid(); other_sector uuid:=gen_random_uuid();
 ord uuid:=gen_random_uuid(); lot uuid:=gen_random_uuid(); piece uuid:=gen_random_uuid();
 quantity_piece uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid(); foreign_batch uuid:=gen_random_uuid();
 cells text[]:=array_fill(''::text,ARRAY[33]); base jsonb; op jsonb; d jsonb; f jsonb; duplicate jsonb;
 replacement jsonb; texture jsonb; receipt jsonb; catalog jsonb; m1 jsonb; m2 jsonb; module jsonb;
 share jsonb; guide jsonb; payload jsonb; snapshot jsonb; now_snapshot jsonb; denied boolean;
 rev integer; after_rev integer; i integer; key text; production_count bigint; expected_state text;
 marker text:='PRIVATE_FIDELITY_QA_MARKER';
BEGIN
 INSERT INTO auth.users(id,email) VALUES(actor,actor::text||'@example.invalid');
 INSERT INTO public.profiles(id,name,email,role,active)
 VALUES(actor,'Fidelity QA',actor::text||'@example.invalid','admin',true)
 ON CONFLICT(id) DO UPDATE SET role='admin',active=true;
 INSERT INTO public.sectors(id,name,active)
 VALUES(sector,'Fidelity QA '||sector,true),(other_sector,'Fidelity QA '||other_sector,true);
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claim.role','authenticated',true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||sector)::text,true);
 INSERT INTO public.production_orders(id,order_code,created_by) VALUES(ord,'FIDELITY-QA-'||ord,actor);
 INSERT INTO public.production_lots(id,order_id,lot_code,production_order_id,created_by)
 VALUES(lot,ord,'FIDELITY-QA-'||lot,ord,actor);
 INSERT INTO public.promob_import_batches(id,file_name,imported_by)
 VALUES(batch,'fidelity-synthetic.csv',actor),(foreign_batch,'fidelity-foreign.csv',actor);
 INSERT INTO public.production_pieces(id,piece_uid,traceability_code,production_order_id,lot_id,
  piece_name,length,width,height,thickness,quantity,is_active,created_by,pcp_import_batch_id)
 VALUES(piece,'FIDELITY-QA-'||piece,'99001122',ord,lot,'Painel sintético QA',350,350,152,15,1,true,actor,batch),
  (quantity_piece,'FIDELITY-QA-'||quantity_piece,'99001123',ord,lot,'Quantidade sintética QA',350,350,152,15,2,true,actor,batch);
 INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
 VALUES('production_pieces',piece::text,sector,'request'),
  ('production_pieces',quantity_piece::text,sector,'request'),
  ('promob_import_batches',batch::text,sector,'request'),
  ('promob_import_batches',foreign_batch::text,other_sector,'request') ON CONFLICT DO NOTHING;
 cells[6]:='350';cells[7]:='152';cells[8]:='15';cells[14]:='QA-PRODUCT';
 cells[15]:='99001122';cells[16]:='QA-PROG-A';cells[17]:='QA-PROG-B';
 cells[24]:='C:\\drawings\\QA-DRAWING.BMP';cells[25]:='99001122';
 INSERT INTO public.pcp_import_rows(batch_id,row_number,barcode_normalized,normalized_payload,raw_cells)
 VALUES(batch,1,'99001122','{}',to_jsonb(cells));
 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id),count(*) INTO snapshot,production_count
 FROM public.production_pieces p WHERE p.id IN(piece,quantity_piece);

 -- Unauthenticated, inactive and cross-sector clients must fail before reading metadata.
 PERFORM set_config('request.jwt.claim.sub','',true);
 PERFORM set_config('request.jwt.claims','{}',true);
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('piece',jsonb_build_object('piece_id',piece));
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Anonymous technical access accepted';END IF;
 PERFORM set_config('request.jwt.claim.sub',actor::text,true);
 PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 UPDATE public.profiles SET active=false WHERE id=actor;
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('piece',jsonb_build_object('piece_id',piece));
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Inactive account read technical data';END IF;
 UPDATE public.profiles SET active=true WHERE id=actor;
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||other_sector)::text,true);
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('piece',jsonb_build_object('piece_id',piece));
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Cross-sector piece read accepted';END IF;
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('catalog',jsonb_build_object('batch_id',batch));
 EXCEPTION WHEN insufficient_privilege THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Cross-sector reference catalog accepted';END IF;
 PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||sector)::text,true);

 op:='{"id":"qa-hole","type":"hole","face":"A","x":25,"y":30,"diameter":5,"depth":10,"through":false,"state":"validated","source":{"manual":true},"confirmed":{"face":true,"position":true,"diameter":true,"depth":true,"through":true}}';
 base:=jsonb_build_object('schema_version',1,'frame',jsonb_build_object('units','mm','origin','lower-left-A',
  'confirmed',true,'source',jsonb_build_object('manual',true,'name',marker)),'operations',jsonb_build_array(op),
  'annotations','[]'::jsonb,'material',jsonb_build_object('name','MDF QA 2F','state','validated',
  'source',jsonb_build_object('manual',true,'native_document',marker),'base_color','#e8e6df','roughness',0.8),
  'grain',jsonb_build_object('state','validated','mode','longitudinal','source',marker),'edges','[]'::jsonb);
 d:=public.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',piece,'revision',0,'document',base));
 IF (d->>'revision')::int<>1 OR (d->'validation'->>'validated')::boolean THEN RAISE EXCEPTION 'Draft revision/validation identity failed';END IF;
 d:=public.piece_technical_workspace_v1('validate',jsonb_build_object('piece_id',piece,'revision',1));
 IF d->'validation'->'validated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Valid measured document rejected';END IF;
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',piece,'revision',0,'document',base));
 EXCEPTION WHEN serialization_failure THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Stale technical revision accepted';END IF;
 -- Missing numeric parameters may be saved as a draft, but never validated.
 FOREACH key IN ARRAY ARRAY['diameter','depth','x','through'] LOOP
  rev:=(d->>'revision')::int;
  d:=public.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',piece,'revision',rev,
   'document',jsonb_set(base,ARRAY['operations','0',key],'null'::jsonb)));
  denied:=false;BEGIN
   PERFORM public.piece_technical_workspace_v1('validate',jsonb_build_object('piece_id',piece,'revision',d->'revision'));
  EXCEPTION WHEN OTHERS THEN denied:=true;END;
  IF NOT denied THEN RAISE EXCEPTION 'Forged validated operation accepted with null %',key;END IF;
 END LOOP;
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',piece,'revision',d->'revision',
   'document',base||'{"material":{"texture_url":"https://invalid.example/private.png"}}'));
 EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Arbitrary client texture URL accepted';END IF;

 -- Acceptance is durable in the queue before any processor runs or client retries.
 f:=pg_temp.fidelity_ref(batch,'machine/QA-PROG-A.cix',repeat('a',64),
  jsonb_build_object('parser_version','synthetic-qa/1','status','review_required','operations',jsonb_build_array(op)));
 IF f->'dimensions_mm' IS DISTINCT FROM '[350,152,15]'::jsonb THEN RAISE EXCEPTION 'CSV structured reference axes lost';END IF;
 SELECT state INTO expected_state FROM private.piece_reference_files_v2 WHERE id=(f->>'id')::uuid;
 IF expected_state<>'queued' OR NOT EXISTS(SELECT 1 FROM private.piece_reference_files_v2 WHERE id=(f->>'id')::uuid AND accepted_at IS NOT NULL AND attempts=0) THEN RAISE EXCEPTION 'Accepted reference not durably queued';END IF;
 catalog:=public.piece_technical_workspace_v1('catalog',jsonb_build_object('batch_id',batch));
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(catalog->'files') x WHERE x->>'id'=f->>'id' AND x->>'state'='queued') THEN RAISE EXCEPTION 'Reload lost accepted reference job';END IF;
 FOR i IN 1..20 LOOP
  EXIT WHEN NOT EXISTS(SELECT 1 FROM private.piece_reference_files_v2 WHERE id=(f->>'id')::uuid AND state='queued');
  PERFORM private.process_piece_references_v2();
 END LOOP;
 IF NOT EXISTS(SELECT 1 FROM private.piece_reference_links_v2 WHERE file_id=(f->>'id')::uuid AND piece_id=piece AND method='exact') THEN RAISE EXCEPTION 'Exact A program reference not indexed';END IF;
 receipt:=public.piece_technical_workspace_v1('reserve',jsonb_build_object('batch_id',batch,'relative_path','machine/QA-PROG-A.cix','original_name','QA-PROG-A.cix','kind','machining','mime','application/json','byte_size',128,'sha256',repeat('a',64)));
 IF receipt->>'id'<>f->>'id' OR receipt->'unchanged' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Retry duplicated accepted source';END IF;

 -- Same basename in another folder is ambiguous; it must not retain the first exact link.
 duplicate:=pg_temp.fidelity_ref(batch,'another-machine/QA-PROG-A.cix',repeat('b',64),
  jsonb_build_object('parser_version','synthetic-qa/1','status','review_required','operations',jsonb_build_array(op)));
 PERFORM private.process_piece_references_v2();
 IF EXISTS(SELECT 1 FROM private.piece_reference_links_v2 WHERE file_id IN((f->>'id')::uuid,(duplicate->>'id')::uuid) AND method='exact')
  OR EXISTS(SELECT 1 FROM private.piece_reference_files_v2 WHERE id IN((f->>'id')::uuid,(duplicate->>'id')::uuid) AND state<>'ambiguous') THEN RAISE EXCEPTION 'Ambiguous source silently selected first basename';END IF;
 receipt:=public.piece_technical_workspace_v1('link',jsonb_build_object('piece_id',piece,'file_id',duplicate->'id'));
 IF receipt->'linked' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Explicit ambiguous link failed';END IF;
 d:=public.piece_technical_workspace_v1('propose',jsonb_build_object('piece_id',piece,'file_id',duplicate->'id'));
 IF d->'frame'->'confirmed' IS DISTINCT FROM 'false'::jsonb OR d->'operations'->0->>'state'<>'pending'
  OR d->'operations'->0->'confirmed' IS DISTINCT FROM '{}'::jsonb OR d->'validation'->'validated' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Parser proposal auto-confirmed machining';END IF;

 -- Materials with equal names but different full qualifiers remain distinct identities.
 m1:=public.piece_technical_workspace_v1('material_save',jsonb_build_object('material',
  jsonb_build_object('name','ULTRA QA','manufacturer','Maker One','line','Line A','finish','2F'),
  'aliases',jsonb_build_array('ULTRA QA Maker One Line A 2F','Maker One ULTRA QA 2F')));
 m2:=public.piece_technical_workspace_v1('material_save',jsonb_build_object('material',
  jsonb_build_object('name','ULTRA QA','manufacturer','Maker Two','line','Line B','finish','1F'),
  'aliases',jsonb_build_array('ULTRA QA Maker Two Line B 1F')));
 IF m1->>'id'=m2->>'id' THEN RAISE EXCEPTION 'Full material qualifiers collapsed';END IF;
 catalog:=public.piece_technical_workspace_v1('catalog',jsonb_build_object('batch_id',batch));
 IF NOT EXISTS(SELECT 1 FROM jsonb_array_elements(catalog->'materials') x WHERE x->>'id'=m1->>'id' AND x->'aliases' ? 'ULTRA QA Maker One Line A 2F' AND x->>'finish'='2F') THEN RAISE EXCEPTION 'Exact/full material aliases lost';END IF;

 -- A protected, authorized sample may become an inline preview; paths and native data must not.
 texture:=pg_temp.fidelity_ref(batch,'samples/qa-texture.png',repeat('c',64),
  '{"parser_version":"synthetic-qa/1","status":"ready","operations":[],"preview_data_url":"data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6zU8AAAAASUVORK5CYII="}', 'texture');
 PERFORM private.process_piece_references_v2();
 base:=base||jsonb_build_object('source_revision',jsonb_build_object('file_id',duplicate->'id','hash',repeat('b',64),'revision',1),
  'native_document',jsonb_build_object('private',marker),
  'operations',jsonb_build_array(op||jsonb_build_object('source',jsonb_build_object('manual',true,'name',marker),
   'native',jsonb_build_object('program',marker,'native_document',jsonb_build_object('path',marker)),
   'source_parameters',jsonb_build_object('program',marker))),
  'material',(base->'material')||jsonb_build_object('catalog_id',m1->'id','texture_file_id',texture->'id',
   'texture_authorized',true,'texture_source',marker,'texture_width_mm',100,'texture_height_mm',100,
   'grain_axis_degrees',0,'aliases',jsonb_build_array(marker),'native_document',jsonb_build_object('path',marker)));
 d:=public.piece_technical_workspace_v1('save',jsonb_build_object('piece_id',piece,'revision',d->'revision','document',base));
 d:=public.piece_technical_workspace_v1('validate',jsonb_build_object('piece_id',piece,'revision',d->'revision'));
 IF d->'validation'->'validated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Manually linked evidence cannot validate';END IF;
 payload:=jsonb_build_object('name','Módulo sintético fidelity','source','Medição QA','environment','Sintético',
  'parts',jsonb_build_array(jsonb_build_object('piece_id',piece,'position','[0,0,0]'::jsonb,'rotation','[0,0,0]'::jsonb,'location','Painel frontal')));
 denied:=false;BEGIN
  PERFORM public.assembly_workspace_v1('save',jsonb_set(payload,'{parts,0,piece_id}',to_jsonb(quantity_piece)));
 EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Assembly accepted production quantity greater than one';END IF;
 module:=public.assembly_workspace_v1('save',payload);
 payload:=jsonb_build_object('id',module->'id','version',module->'version');
 denied:=false;BEGIN PERFORM public.assembly_workspace_v1('share',payload);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Unvalidated assembly shared';END IF;
 module:=public.assembly_workspace_v1('validate',payload);
 share:=public.assembly_workspace_v1('share',payload);
 guide:=public.assembly_guide_v1(share->>'token','99001122');
 IF guide->'validated' IS DISTINCT FROM 'true'::jsonb OR guide->'technical_by_piece'->piece::text->'validation'->'validated' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'Validated assembly/technical guide failed';END IF;
 IF (guide->'parts'->0->'piece'->>'length')::numeric<>350 OR (guide->'parts'->0->'piece'->>'width')::numeric<>152 THEN RAISE EXCEPTION 'Guide lost structured PCP axes';END IF;
 IF guide::text LIKE '%'||marker||'%' OR guide::text LIKE '%native_document%' OR guide::text LIKE '%storage_path%'
  OR guide::text LIKE '%bucket_id%' OR guide::text LIKE '%texture_file_id%' OR guide::text LIKE '%source_parameters%'
  OR guide::text LIKE '%production_order_id%' OR guide::text LIKE '%batch_id%' THEN RAISE EXCEPTION 'External guide leaked native/source/storage fields';END IF;
 IF guide->'technical_by_piece'->piece::text->'material'->>'texture_url' NOT LIKE 'data:image/png;base64,%' THEN RAISE EXCEPTION 'Authorized sample preview missing';END IF;
 denied:=false;BEGIN PERFORM public.assembly_guide_v1(share->>'token','88001122');EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Foreign label selected outside shared assembly';END IF;

 -- Accepting a new source revision invalidates technical review and its assembly snapshot.
 rev:=(d->>'revision')::int;
 replacement:=pg_temp.fidelity_ref(batch,'another-machine/QA-PROG-A.cix',repeat('d',64),
  jsonb_build_object('parser_version','synthetic-qa/2','status','review_required','operations',jsonb_build_array(op)));
 SELECT revision INTO after_rev FROM private.piece_technical_profiles_v2 WHERE piece_id=piece;
 IF after_rev<=rev OR EXISTS(SELECT 1 FROM private.piece_reference_files_v2 WHERE id=(duplicate->>'id')::uuid AND is_current) THEN RAISE EXCEPTION 'Source revision did not retire old evidence/review';END IF;
 d:=public.piece_technical_workspace_v1('piece',jsonb_build_object('piece_id',piece));
 IF d->'validation'->'validated' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Stale technical source remained validated';END IF;
 denied:=false;BEGIN PERFORM public.assembly_guide_v1(share->>'token',NULL);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Stale source kept old public guide valid';END IF;
 denied:=false;BEGIN
  PERFORM public.piece_technical_workspace_v1('finish',jsonb_build_object('file_id',duplicate->'id','analysis','{}'::jsonb));
 EXCEPTION WHEN serialization_failure THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Old completion replaced newer accepted revision';END IF;
 -- Updating the catalog never silently changes a reviewed material.
 PERFORM public.piece_technical_workspace_v1('material_save',jsonb_build_object('material',
  jsonb_build_object('name','ULTRA QA','manufacturer','Maker One','line','Line A','finish','2F','base_color','#ffffff'),
  'aliases',jsonb_build_array('ULTRA QA Maker One Line A 2F')));
 d:=public.piece_technical_workspace_v1('piece',jsonb_build_object('piece_id',piece));
 IF d->'material'->>'state'<>'pending' OR d->'validation'->'validated' IS DISTINCT FROM 'false'::jsonb THEN RAISE EXCEPTION 'Material revision silently preserved validated appearance';END IF;

 SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) INTO now_snapshot FROM public.production_pieces p WHERE p.id IN(piece,quantity_piece);
 IF now_snapshot IS DISTINCT FROM snapshot OR production_count<>2 THEN RAISE EXCEPTION 'Technical workflow mutated production dimensions, quantities or status';END IF;
 IF has_table_privilege('anon','private.piece_reference_files_v2','SELECT')
  OR has_table_privilege('authenticated','private.piece_technical_profiles_v2','UPDATE')
  OR has_function_privilege('anon','public.piece_technical_workspace_v1(text,jsonb)','EXECUTE')
  OR has_function_privilege('authenticated','private.process_piece_references_v2()','EXECUTE') THEN RAISE EXCEPTION 'Unexpected direct metadata/worker privileges';END IF;
END $test$;
ROLLBACK;
SELECT jsonb_build_object('reference_fidelity_rpc_assertions_passed',true,
 'remote_fixture_writes_committed',0,'test_phase','synthetic_metadata_index_and_guide_rpc') AS result;
