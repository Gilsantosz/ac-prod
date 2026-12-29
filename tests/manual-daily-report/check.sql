-- Transactional integration checks: all test facts, profiles and counters roll back.
begin;
select set_config('request.jwt.claims',jsonb_build_object('sub',(select id from public.profiles where active and role='admin' limit 1),'role','authenticated')::text,true);
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM' and active limit 1))::text,true);
set local role authenticated;
do $test$
declare
 b jsonb; r jsonb; r2 jsonb; first_result jsonb; req uuid:=gen_random_uuid(); cell_b uuid; cell_c uuid; cell_e uuid;
 ids uuid[]; later_ids uuid[]; n integer:=0; denied boolean; leave_body jsonb; m jsonb; cell_custom uuid;
begin
 r:=public.manual_daily_report_v1('2001-01-02');
 if (r->>'revision')::integer<>0 or r->'report'<>'null'::jsonb then raise exception 'TEST_EMPTY_REPORT'; end if; n:=n+1;
 select id into cell_b from public.cells where name='Bordo' limit 1;
 select id into cell_c from public.cells where name='Corte' limit 1;
 select id into cell_e from public.cells where name='Embalagem' limit 1;
 b:=jsonb_build_object('date','2001-01-02','shift','1º Turno','supervisors',jsonb_build_object('1º Turno','Teste'),'notes','Teste transacional','rows',jsonb_build_array(
  jsonb_build_object('key','c_homag1','cell_id',cell_b,'values',jsonb_build_object('1º Turno','12.5'),'total','','unit','pieces'),
  jsonb_build_object('key','s1','cell_id',cell_c,'values',jsonb_build_object('1º Turno','7'),'total',''),
  jsonb_build_object('key','s1_sob','cell_id',cell_c,'values',jsonb_build_object('1º Turno','2'),'kind','production','total',''),
  jsonb_build_object('key','emb','cell_id',cell_e,'values',jsonb_build_object('1º Turno','11'),'total','11'),
  jsonb_build_object('key','emb_capas','cell_id',cell_e,'values',jsonb_build_object('1º Turno','3'),'total','3'),
  jsonb_build_object('key','emb_leomob','cell_id',cell_e,'values',jsonb_build_object('1º Turno','5'),'total','5')
 ),'absences',jsonb_build_array(
  jsonb_build_object('id',gen_random_uuid(),'name','Teste Ana','type','falta','shift','1º Turno','cell_name','Corte','reason','Justificativa individual A','started_on','2001-01-02'),
  jsonb_build_object('id',gen_random_uuid(),'name','Teste Bruno','type','afastamento','shift','1º Turno','cell_name','Corte','reason','Justificativa individual B','started_on','2001-01-02')
 ));
 r:=public.manual_daily_report_v1('2001-01-02',b,0,req); first_result:=r;
 if (r->>'revision')::integer<>1 or jsonb_array_length(r->'report'->'absences')<>2 then raise exception 'TEST_MULTIPLE_ABSENCES'; end if; n:=n+1;
 if r->'report'->'absences'->0->>'reason'<> 'Justificativa individual A' then raise exception 'TEST_REASON_A'; end if; n:=n+1;
 if r->'report'->'absences'->1->>'reason'<> 'Justificativa individual B' then raise exception 'TEST_REASON_B'; end if; n:=n+1;
 if (select count(*) from public.production_entries where date='2001-01-02' and source='manual_daily_report')<>4 then raise exception 'TEST_DETAILS_NOT_DOUBLE_COUNTED'; end if; n:=n+1;
 if (select realized_quantity from public.production_entries where date='2001-01-02' and source='manual_daily_report' and metric_unit='meters')<>12.5 then raise exception 'TEST_DECIMAL_METERS'; end if; n:=n+1;
 -- Capas até 20261228230100_closed_covers_in_volumes_v1, volumes depois; a quantidade é a mesma.
 if not exists(select 1 from public.production_entries where date='2001-01-02' and source='manual_daily_report' and metric_unit in ('covers','volumes') and realized_quantity=3 and covers_quantity=3 and produced=0 and machine_name is null and product_name='Capas fechadas') then raise exception 'TEST_PRODUCT_NOT_MACHINE'; end if; n:=n+1;
 if public.manual_daily_report_v1('2001-01-02',b,0,req)<>r then raise exception 'TEST_IDEMPOTENT_RETRY'; end if; n:=n+1;
 select array_agg(id order by id) into ids from public.production_entries where date='2001-01-02' and source='manual_daily_report';
 b:=jsonb_set(r->'report','{rows,0,values,1º Turno}','"20.25"');
 r2:=public.manual_daily_report_v1('2001-01-02',b,1,gen_random_uuid());
 select array_agg(id order by id) into later_ids from public.production_entries where date='2001-01-02' and source='manual_daily_report';
 if ids<>later_ids or (r2->>'revision')::integer<>2 then raise exception 'TEST_STABLE_ENTRIES'; end if; n:=n+1;
 if (select realized_quantity from public.production_entries where date='2001-01-02' and source='manual_daily_report' and metric_unit='meters')<>20.25 then raise exception 'TEST_REPLACE_VOLUME'; end if; n:=n+1;
 denied:=false; begin perform public.manual_daily_report_v1('2001-01-02',b,0,gen_random_uuid()); exception when sqlstate '40001' then denied:=true; end;
 if not denied then raise exception 'TEST_STALE_REPORT'; end if; n:=n+1;
 b:=r2->'report'; denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-02',jsonb_set(b,'{rows,0,values,1º Turno}','"-1"'),2,gen_random_uuid()); exception when others then if sqlerrm like '%MANUAL_REPORT_INVALID%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_NEGATIVE'; end if; n:=n+1;
 denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-02',jsonb_set(b,'{rows,0,cell_id}',to_jsonb(gen_random_uuid()::text)),2,gen_random_uuid()); exception when sqlstate '42501' then denied:=true; end;
 if not denied then raise exception 'TEST_FOREIGN_CELL'; end if; n:=n+1;
 denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-02',jsonb_set(b,'{absences}',(b->'absences')||jsonb_build_array(b->'absences'->0)),2,gen_random_uuid()); exception when others then if sqlerrm like '%MANUAL_REPORT_INVALID%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_DUPLICATE_PERSON'; end if; n:=n+1;
 denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-02',jsonb_set(b,'{absences,0,reason}','""'),2,gen_random_uuid()); exception when others then if sqlerrm like '%MANUAL_REPORT_INVALID%' then denied:=true; else raise; end if; end;
 if not denied then raise exception 'TEST_INDIVIDUAL_REASON_REQUIRED'; end if; n:=n+1;
 r:=public.manual_daily_report_v1('2001-01-05');
 perform public.manual_daily_report_v1('2001-01-05',jsonb_build_object('date','2001-01-05','shift','1º Turno','supervisors','{}'::jsonb,'rows','[]'::jsonb,'absences',jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'name','Teste Carla','type','falta','shift','1º Turno','cell_name','Corte','reason','Motivo de Carla','started_on','2001-01-05'))),0,gen_random_uuid());
 r:=public.manual_daily_report_v1('2001-01-05');
 if jsonb_array_length(r->'report'->'absences')<>2 then raise exception 'TEST_APPEND_NEW_LEAVE_TO_EXISTING_ABSENCES'; end if; n:=n+1;
 m:=r->'machines'->0;
 if m is not null then
  select (value->>'id')::uuid into cell_custom from jsonb_array_elements(r->'cells') where value->>'name'=m->>'cell_name';
  perform public.manual_daily_report_v1('2001-01-06',jsonb_build_object('date','2001-01-06','shift','1º Turno','supervisors','{}'::jsonb,'rows',jsonb_build_array(jsonb_build_object('key','custom-'||gen_random_uuid()::text,'label',m->>'name','section',m->>'cell_name','unit',public.production_metric_unit_for_cell(m->>'cell_name',null,null),'cell_id',cell_custom,'machine_id',m->>'id','values',jsonb_build_object('1º Turno','1'),'total','')),'absences','[]'::jsonb),0,gen_random_uuid());
  if not exists(select 1 from public.production_entries where date='2001-01-06' and source='manual_daily_report' and machine_id=(m->>'id')::uuid) then raise exception 'TEST_REGISTERED_MACHINE_LINK'; end if; n:=n+1;
 end if;
 r:=public.manual_daily_report_v1('2001-01-03');
 if jsonb_array_length(r->'leaves')<>1 or r->'leaves'->0->>'name'<>'Teste Bruno' then raise exception 'TEST_LEAVE_PERSISTS'; end if; n:=n+1;
 leave_body:=jsonb_set(r->'leaves'->0,'{ended_on}','"2001-01-03"');
 b:=jsonb_build_object('date','2001-01-03','shift','1º Turno','supervisors','{}'::jsonb,'rows','[]'::jsonb,'absences',jsonb_build_array(leave_body));
 perform public.manual_daily_report_v1('2001-01-03',b,0,gen_random_uuid());
 r:=public.manual_daily_report_v1('2001-01-04');
 if jsonb_array_length(r->'leaves')<>0 then raise exception 'TEST_LEAVE_ENDS'; end if; n:=n+1;
 b:=jsonb_set(b,'{date}','"2001-01-04"');
 b:=jsonb_set(b,'{absences}',jsonb_build_array(first_result->'report'->'absences'->1)); denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-04',b,0,gen_random_uuid()); exception when sqlstate '40001' then denied:=true; end;
 if not denied then raise exception 'TEST_STALE_LEAVE'; end if; n:=n+1;
 r:=public.manual_daily_report_v1('2001-01-02');
 if r->'report'->'absences'->1->>'reason'<>'Justificativa individual B' or r->'report'->'absences'->1->>'type'<>'afastamento' then raise exception 'TEST_HISTORICAL_SNAPSHOT'; end if; n:=n+1;
 b:=jsonb_set(r->'report','{rows,0,values,1º Turno}','"22.5"');
 r:=public.manual_daily_report_v1('2001-01-02',b,2,gen_random_uuid());
 if jsonb_array_length(public.manual_daily_report_v1('2001-01-04')->'leaves')<>0 then raise exception 'TEST_HISTORY_EDIT_CANNOT_REOPEN'; end if; n:=n+1;
 b:=jsonb_set(r->'report','{rows}','[]');
 b:=jsonb_set(b,'{absences}','[]');
 perform public.manual_daily_report_v1('2001-01-02',b,3,gen_random_uuid());
 if exists(select 1 from public.production_entries where date='2001-01-02' and source='manual_daily_report' and approval_status='valid') then raise exception 'TEST_CLEAR_CORRECTION'; end if; n:=n+1;
 perform set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='CS' limit 1))::text,true);
 r:=public.manual_daily_report_v1('2001-01-02');
 if r->'report'<>'null'::jsonb or jsonb_array_length(r->'leaves')<>0 then raise exception 'TEST_SECTOR_ISOLATION'; end if; n:=n+1;
 perform set_config('request.headers','{}',true); denied:=false;
 begin perform public.manual_daily_report_v1('2001-01-02'); exception when sqlstate '42501' then denied:=true; end;
 if not denied then raise exception 'TEST_CONTEXT_REQUIRED'; end if; n:=n+1;
 perform set_config('manual_report_test.checks',n::text,true);
end $test$;
reset role;
insert into public.sector_profiles(sector_id,profile_id) select s.id,auth.uid() from public.sectors s where s.name='LSM' on conflict do nothing;
update public.profiles set role='viewer',permissions='{"view_daily_summary":true,"register_production":false,"register_manual_production":false}' where id=auth.uid();
select set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(select id from public.sectors where name='LSM' limit 1))::text,true);
set local role authenticated;
do $test$ declare r jsonb; denied boolean:=false; begin
 r:=public.manual_daily_report_v1('2001-01-02');
 if r->>'can_write'<>'false' then raise exception 'TEST_VIEWER_READ_ONLY'; end if;
 begin perform public.manual_daily_report_v1('2001-01-02','{}',0,gen_random_uuid()); exception when sqlstate '42501' then denied:=true; end;
 if not denied then raise exception 'TEST_VIEWER_CANNOT_WRITE'; end if;
 if has_function_privilege('anon','public.manual_daily_report_v1(date,jsonb,integer,uuid)','execute') then raise exception 'TEST_ANON_DENIED'; end if;
 perform set_config('manual_report_test.checks',(current_setting('manual_report_test.checks')::integer+3)::text,true);
end $test$;
reset role;
select jsonb_build_object('checks',current_setting('manual_report_test.checks')::integer,'production_rows_retained',0,'all_changes','rolled back by this test') result;
rollback;
