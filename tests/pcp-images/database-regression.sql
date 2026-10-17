-- Run with a maintenance SQL connection in a database with an active PCP operator.
-- Every fixture and production fact is rolled back.
begin;
do $test$
declare actor uuid; selected uuid; batch uuid; image_id uuid; entry_id uuid; cells jsonb; p public.production_pieces;
 code text:='TEST-B1-'||gen_random_uuid()::text; result jsonb; value numeric;
begin
 select pr.id,sp.sector_id into actor,selected from public.profiles pr
 join public.sector_profiles sp on sp.profile_id=pr.id join public.sectors s on s.id=sp.sector_id and s.active
 where pr.active and pr.role='operator' and pr.permissions->>'manage_pcp'='true' limit 1;
 if actor is null then raise exception 'An active operator with manage_pcp and sector access is required';end if;
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 perform set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||selected)::text,true);
 insert into storage.objects(bucket_id,name,owner_id) values('productive-backups',code||'.csv',actor::text);
 batch:=(public.create_pcp_import_batch(jsonb_build_object('file_name',code||'.csv','general_lot_code',code,
  'raw_xml_storage_path',code||'.csv','file_size',200,'total_lines',1,'valid_lines',1,'source_format','csv'))->>'id')::uuid;
 select jsonb_agg(case when n=5 then to_jsonb('210'::text) when n=6 then to_jsonb('540'::text)
  when n=23 then to_jsonb('C:/Imagens_Promob/BAS00270787A.BMP'::text) else to_jsonb(''::text) end order by n)
 into cells from generate_series(0,32)n;
 result:=public.commit_pcp_import(batch,code,code,'Teste','Teste','csv',2,jsonb_build_array(jsonb_build_object('row_number',1,
  'orderCode',code,'generalLotCode',code,'clientLotCode',code,'customer','Teste','barcode',code,'physicalBarcode',code,
  'pieceCode',code,'pieceName','Teste','width','210','height','540','thickness','18','route','CORTE BOR','sourceFormat','csv','raw_cells',cells)),true);
 if result->>'success'<>'true' then raise exception 'PCP commit failed'; end if;
 insert into storage.objects(bucket_id,name,owner_id) values('pcp-piece-images',batch::text||'/test.bmp',actor::text);
 insert into public.pcp_piece_images(batch_id,file_key,original_name,storage_path,content_type,byte_size,sha256,uploaded_by)
 values(batch,'BAS00270787A.BMP','BAS00270787A.BMP',batch::text||'/test.bmp','image/bmp',100,repeat('a',64),actor) returning id into image_id;
 result:=public.set_pcp_image_edges(image_id,array['left','right'],1,'detected');
 if (result->>'total_meters')::numeric<>.42 then raise exception 'Rotated B1 result incorrect';end if;
 select * into p from public.production_pieces where pcp_import_batch_id=batch;
 insert into public.production_stage_readings(lot_id,item_id,piece_id,tag_value,status,client_event_id)
 values(p.lot_id,p.legacy_production_lot_item_id,p.id,code,'approved',code);
 insert into public.production_entries(date,shift,cell,hour,produced,client_event_id,lot_id,pcp_import_batch_id,metric_unit,realized_quantity)
 values(current_date,'1','Bordeadeira','08:00',1,code,p.lot_id,batch,'meters',1) returning id,realized_quantity into entry_id,value;
 if value is distinct from .42 then raise exception 'Scan must use .42 m instead of piece count: %',value; end if;
 perform public.set_pcp_image_edges(image_id,array[]::text[],1,'reviewed');
 select realized_quantity into value from public.production_entries where id=entry_id;
 if value is distinct from .42 then raise exception 'Historical metric was rewritten';end if;
 insert into public.production_stage_readings(lot_id,item_id,piece_id,tag_value,status,client_event_id)
 values(p.lot_id,p.legacy_production_lot_item_id,p.id,code,'approved',code||'-zero');
 insert into public.production_entries(date,shift,cell,hour,produced,client_event_id,lot_id,pcp_import_batch_id,metric_unit)
 values(current_date,'1','Bordeadeira','09:00',1,code||'-zero',p.lot_id,batch,'meters') returning id,realized_quantity into entry_id,value;
 if value is distinct from 0 then raise exception 'Confirmed zero was replaced by one: %',value;end if;
 update public.production_entries set notes='Teste de preservação do zero' where id=entry_id returning realized_quantity into value;
 if value is distinct from 0 then raise exception 'Confirmed zero changed on update';end if;
end $test$;
select 'PCP import, rotated B1, scan meters, historical preservation and zero passed' as result;
rollback;
