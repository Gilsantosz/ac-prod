-- Pure validator regression. No original production records or files are changed.
BEGIN;
DO $test$
DECLARE p public.production_pieces; base jsonb; hole jsonb; groove jsonb; outline jsonb; bad jsonb; candidate jsonb;
 denied boolean; key text; rejected_cases integer:=0;
BEGIN
 p.length:=350;p.width:=152;p.thickness:=15;
 hole:='{"id":"hole-qa","type":"hole","face":"A","x":12.5,"y":20,"diameter":5,"depth":12.5,"through":false,"state":"validated","source":"Fixture dimensional conferida","confirmed":{"face":true,"position":true,"diameter":true,"depth":true,"through":true}}';
 base:=jsonb_build_object('schema_version',1,'frame',jsonb_build_object('units','mm','origin','lower-left-A','source','Referencial QA','confirmed',true),'operations',jsonb_build_array(hole));
 PERFORM private.validate_piece_technical_v2(base,p);
 -- Every required field is checked with null-safe comparisons, including JSON booleans.
 FOREACH key IN ARRAY ARRAY['type','face','x','y','diameter','depth','through','source','id'] LOOP
  denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(hole-key)),p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
  IF NOT denied THEN RAISE EXCEPTION 'Missing required field accepted: %',key;END IF;rejected_cases:=rejected_cases+1;
 END LOOP;
 FOR bad IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
  hole||'{"x":null}',hole||'{"diameter":0}',hole||'{"x":1}',hole||'{"depth":15}',hole||'{"depth":14,"through":true}',
  hole||'{"source":""}',hole||'{"source":{"manual":false}}',hole||'{"type":"unknown"}',
  hole||jsonb_build_object('confirmed',(hole->'confirmed')||'{"face":"true"}'),
  hole||jsonb_build_object('type','pocket','length',20,'width',10,'angle',0),
  hole||jsonb_build_object('type','slot','width',7,'depth',6,'path',jsonb_build_array(jsonb_build_array(0,139),jsonb_build_array(350,139)),'confirmed',(hole->'confirmed')||'{"path":true,"width":true}')
 )) LOOP
  denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(bad)),p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
  IF NOT denied THEN RAISE EXCEPTION 'Invalid technical operation accepted: %',bad;END IF;rejected_cases:=rejected_cases+1;
 END LOOP;
 groove:=hole||'{"id":"slot-qa","type":"slot","path":[[-2,139],[352,139]],"width":7,"depth":6,"end_style":"square"}'||jsonb_build_object('confirmed',(hole->'confirmed')||'{"path":true,"width":true,"end_style":true,"overrun":true}');
 PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(groove)),p);
 denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(jsonb_set(groove,'{confirmed,overrun}','false'))),p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Unreviewed source overrun accepted';END IF;rejected_cases:=rejected_cases+1;
 outline:='{"id":"outline-qa","type":"profile","purpose":"final_outline","face":"A","path":[[0,0],[350,0],[350,152],[0,152]],"source":"Final contour QA","state":"validated","confirmed":{"face":true,"path":true,"profile":true}}';
 PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(outline)),p);
 denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(outline||'{"path":[[0,0],[350,152],[0,152],[350,0]]}')),p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Self-intersecting final contour accepted';END IF;rejected_cases:=rejected_cases+1;
 FOR candidate IN SELECT value FROM jsonb_array_elements(jsonb_build_array(
  jsonb_set(base,'{frame,units}','"inch"'),jsonb_set(base,'{frame,dimension_conflict}','true'),
  jsonb_set(base,'{operations}',jsonb_build_array(hole,hole)),
  base||'{"grain":{"state":"validated","mode":"angle","source":"QA"}}',
  base||'{"material":{"state":"validated","name":"Material QA","source":"QA","texture_file_id":"00000000-0000-4000-8000-000000000001","texture_authorized":true}}'
 )) LOOP
  denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(candidate,p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
  IF NOT denied THEN RAISE EXCEPTION 'Invalid frame/material/grain identity accepted';END IF;rejected_cases:=rejected_cases+1;
 END LOOP;
 SELECT jsonb_agg(hole||jsonb_build_object('id','hole-'||n)) INTO bad FROM generate_series(1,129)n;
 denied:=false;BEGIN PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',bad),p);EXCEPTION WHEN OTHERS THEN denied:=true;END;
 IF NOT denied THEN RAISE EXCEPTION 'Renderer operation cap exceeded';END IF;rejected_cases:=rejected_cases+1;
 -- Legacy PCP stores its original F/G in width/height. Those axes govern bounds.
 p.pcp_import_batch_id:=gen_random_uuid();p.length:=900;p.width:=890;p.height:=900;p.thickness:=25;
 PERFORM private.validate_piece_technical_v2(jsonb_set(base,'{operations}',jsonb_build_array(hole||'{"x":880,"y":890,"depth":12.5}')),p);
 IF rejected_cases<28 THEN RAISE EXCEPTION 'Incomplete negative-case coverage: %',rejected_cases;END IF;
END $test$;
ROLLBACK;
SELECT jsonb_build_object('technical_validator_assertions_passed',true,'production_records_changed',0) AS result;
