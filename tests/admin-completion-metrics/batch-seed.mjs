import assert from 'node:assert/strict';
import {id} from './fixture.mjs';

// Disposable facts only: each batch has one lot, at most 3,500 physical pieces.
export async function seedBatchMetrics(db,{pieces=6,perLot=3,steps=3}={}){
 assert.ok(Number.isInteger(pieces)&&pieces>0&&Number.isInteger(perLot)&&perLot>0&&perLot<=3500);
 const routes=[['cut','Corte'],['edge','Bordo'],['packaging','Embalagem'],['shipping','Expedição'],['special_pivot','Marcenaria'],['drilling','Furação'],['assembly','Montagem']].slice(0,steps);
 const csvRoutes=routes.slice(0,3).map(([code])=>code);
 assert.equal(routes.length,steps);
 const actor=id(1),sector=id(10),otherActor=id(2);
 await db.query("INSERT INTO public.profiles VALUES($1,'admin',true,'{}'),($2,'user',true,'{\"view_dashboards\":true}')",[actor,otherActor]);
 for(const [index,[code,name]] of routes.entries()){
  await db.query('INSERT INTO public.cells VALUES($1,$2)',[id(100+index),name]);
  await db.query('INSERT INTO public.routing_steps VALUES($1,$2,true)',[code,id(100+index)]);
 }
 await db.query(`CREATE TEMP TABLE batch_seed AS SELECT g,
 ('00000000-0000-4000-8000-'||lpad((1000000+g)::text,12,'0'))::uuid piece,
 ('00000000-0000-4000-8000-'||lpad((2000000+(g-1)/$2::int)::text,12,'0'))::uuid lot,
 ('00000000-0000-4000-8000-'||lpad((3000000+(g-1)/$2::int)::text,12,'0'))::uuid batch,
 ('00000000-0000-4000-8000-'||lpad((4000000+2*((g-1)/$2::int)+g%2)::text,12,'0'))::uuid imported,
 ('00000000-0000-4000-8000-'||lpad((5000000+g)::text,12,'0'))::uuid item,
 ('00000000-0000-4000-8000-'||lpad((6000000+(g-1)/$2::int)::text,12,'0'))::uuid ordered,
 g%2=1 admin FROM generate_series(1,$1::int)g`,[pieces,perLot]);
 await db.exec("INSERT INTO public.promob_import_batches SELECT DISTINCT batch,'SYNTH-'||batch FROM batch_seed;INSERT INTO public.production_lots SELECT DISTINCT lot,batch,'SYNTH-'||lot,ordered,ordered FROM batch_seed;");
 for(const uid of [actor,otherActor])await db.query('INSERT INTO private.grants SELECT DISTINCT $1::uuid,$2::uuid,s.lot,c.name FROM batch_seed s CROSS JOIN public.cells c',[uid,sector]);
 await db.query("INSERT INTO private.ws_ownership SELECT DISTINCT 'promob_import_batches',batch::text,$1::uuid FROM batch_seed UNION ALL SELECT DISTINCT 'production_lots',lot::text,$1::uuid FROM batch_seed UNION ALL SELECT 'production_pieces',piece::text,$1::uuid FROM batch_seed",[sector]);
 await db.exec("INSERT INTO public.production_pieces SELECT piece,batch,lot,item,lpad(g::text,27,'0') FROM batch_seed;INSERT INTO public.production_lot_items SELECT item,lot,1.5 FROM batch_seed;");
 await db.query("INSERT INTO private.external_packaging_imports SELECT DISTINCT imported,batch,$1::uuid,'completed','2026-10-18T15:00:00Z'::timestamptz,CASE WHEN admin THEN 'admin_confirmation' ELSE 'official_csv' END,'2026-10-18T14:00:00Z'::timestamptz FROM batch_seed",[sector]);
 await db.query(`INSERT INTO private.external_packaging_decisions(import_id,piece_id,root_piece_id,processed,action,result,apply_before_state,after_state,route_prefix,match_context,processed_at)
 SELECT imported,piece,piece,true,'complete','externally_completed',state,state||jsonb_build_object('completed_steps',codes),codes,
 CASE WHEN admin THEN jsonb_build_object('admin_metric_eligible',true,'source_kind','admin_confirmation','unit_identity_proven',true,'diagnostic_details',repeat(md5(g::text),75)) ELSE '{}'::jsonb END,'2026-10-18T15:00:00Z'::timestamptz
 FROM batch_seed CROSS JOIN LATERAL(SELECT CASE WHEN admin THEN $1::text[] ELSE $2::text[] END codes)r
 CROSS JOIN LATERAL(SELECT jsonb_build_object('id',piece,'lot_id',lot,'pcp_import_batch_id',batch,'route_steps',codes,'completed_steps','[]'::jsonb,'width',1000,'height',500,'length',500,'thickness',18,'material','MDF 2000X1000X18MM','notes',repeat(md5(g::text),30))state)j`,[routes.map(([code])=>code),csvRoutes]);
 await db.query("INSERT INTO private.external_packaging_evidence SELECT s.imported,s.piece,step,NOT s.admin AND step='packaging' FROM batch_seed s CROSS JOIN unnest(CASE WHEN s.admin THEN $1::text[] ELSE $2::text[] END)step",[routes.map(([code])=>code),csvRoutes]);
 await db.exec(`INSERT INTO public.pcp_import_rows SELECT batch,lpad(g::text,27,'0'),g,jsonb_build_object('width','1000','height','500','thickness','18','imageFileName','SYNTH-'||g||'.BMP','raw_cells',to_jsonb(ARRAY(SELECT md5(g::text||'/'||n::text) FROM generate_series(1,30)n))) FROM batch_seed;
 INSERT INTO public.pcp_piece_images SELECT batch,'SYNTH-'||g||'.BMP',jsonb_build_object('status','reviewed','sides',ARRAY['top','left'],'horizontal_axis',0,'horizontal_mm',1000,'vertical_mm',500,'meters_per_piece',1.5) FROM batch_seed;
 CREATE UNIQUE INDEX fixture_ownership ON private.ws_ownership(relation_name,resource_id);
 CREATE INDEX fixture_grants ON private.grants(profile_id,sector_id,lot_id);
 CREATE INDEX fixture_lot_batch ON public.production_lots(pcp_import_batch_id);
 CREATE INDEX fixture_piece_lot ON public.production_pieces(lot_id,pcp_import_batch_id);
 CREATE INDEX fixture_completed ON private.external_packaging_decisions(import_id,piece_id,id) WHERE processed AND action='complete' AND result='externally_completed';
 CREATE UNIQUE INDEX fixture_evidence ON private.external_packaging_evidence(import_id,piece_id,step_code);
 CREATE INDEX fixture_evidence_piece ON private.external_packaging_evidence(piece_id,step_code);
 CREATE INDEX fixture_origin_barcode ON public.pcp_import_rows(batch_id,barcode_normalized);
 CREATE UNIQUE INDEX fixture_origin_row ON public.pcp_import_rows(batch_id,row_number);
 CREATE INDEX fixture_images ON public.pcp_piece_images(batch_id,file_key);
 CREATE INDEX fixture_reading_piece_status ON public.production_stage_readings(piece_id,status);
 ANALYZE;`);
 return {actor,otherActor,sector,routes};
}
