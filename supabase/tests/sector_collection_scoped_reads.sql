-- Isolated schema clone only. Fixture writes/ACLs/activation all ROLLBACK.
-- Two physical cells share a stage and a lot; global cache deliberately differs.
BEGIN;
SET LOCAL statement_timeout='30s';
CREATE FUNCTION pg_temp.assert_true(condition boolean,label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
 IF condition IS DISTINCT FROM true THEN RAISE EXCEPTION 'ASSERTION_FAILED: %',label; END IF;
END; $$;
CREATE FUNCTION pg_temp.expect_denied(statement text,label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN insufficient_privilege THEN RETURN; END;
 RAISE EXCEPTION 'EXPECTED_DENIAL: %',label;
END; $$;
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT ON public.cells,public.profiles,public.operators,public.production_stage_readings,
 public.production_cell_lot_states TO authenticated;

-- Fixture creation must not execute the real collection write pipeline. Restore
-- ordinary trigger behavior before any authenticated authorization assertion.
SET LOCAL session_replication_role=replica;
INSERT INTO auth.users(id,email) VALUES
 ('aaaaaaaa-2222-4222-8222-000000000001','collection-admin@example.invalid'),
 ('aaaaaaaa-2222-4222-8222-000000000002','collection-sector-a@example.invalid'),
 ('aaaaaaaa-2222-4222-8222-000000000003','collection-sector-b@example.invalid'),
 ('aaaaaaaa-2222-4222-8222-000000000004','collection-unassigned@example.invalid'),
 ('aaaaaaaa-2222-4222-8222-000000000005','collection-inactive@example.invalid');
INSERT INTO public.profiles(id,name,email,role,active,permissions) VALUES
 ('aaaaaaaa-2222-4222-8222-000000000001','Admin','collection-admin@example.invalid','admin',true,'{}'),
 ('aaaaaaaa-2222-4222-8222-000000000002','Manager A','collection-sector-a@example.invalid','manager',true,'{"view_collection":true,"view_cells":true,"view_traceability":true}'),
 ('aaaaaaaa-2222-4222-8222-000000000003','Viewer B','collection-sector-b@example.invalid','viewer',true,'{"view_collection":true,"view_cells":true,"view_traceability":true}'),
 ('aaaaaaaa-2222-4222-8222-000000000004','Unassigned','collection-unassigned@example.invalid','manager',true,'{"view_collection":true,"view_cells":true,"view_traceability":true}'),
 ('aaaaaaaa-2222-4222-8222-000000000005','Inactive','collection-inactive@example.invalid','admin',false,'{}');
INSERT INTO public.cells(id,name,stage_code) VALUES
 ('bbbbbbbb-2222-4222-8222-000000000001','Coleta setor A ','cnc'),
 ('bbbbbbbb-2222-4222-8222-000000000002','Coleta setor B','cnc');
INSERT INTO public.production_machines(id,name,cell_name) VALUES
 ('cccccccc-2222-4222-8222-000000000001','Posto A1','Coleta setor A'),
 ('cccccccc-2222-4222-8222-000000000002','Posto A2','Coleta setor A'),
 ('cccccccc-2222-4222-8222-000000000003','Posto B','Coleta setor B');
INSERT INTO public.operators(id,name,profile_id,shift_start_time,shift_end_time,timezone) VALUES
 ('abababab-2222-4222-8222-000000000001','Collection operator','aaaaaaaa-2222-4222-8222-000000000002','06:00','14:00','UTC');
INSERT INTO public.operator_sessions(operator_id,token_hash,auth_user_id,expires_at,sync_grace_until) VALUES
 ('abababab-2222-4222-8222-000000000001',encode(extensions.digest('fixture-session-token','sha256'),'hex'),
  'aaaaaaaa-2222-4222-8222-000000000002',now()+interval '1 day',now()+interval '1 day');
INSERT INTO public.production_collection_events(client_event_id,raw_value,operator_id,cell_name,result_status,created_at_client,occurred_at) VALUES
 ('collection-fixture-a1','A1','abababab-2222-4222-8222-000000000001','Coleta setor A','approved','2026-09-27 09:00:00+00','2026-09-27 09:00:00+00'),
 ('collection-fixture-a2','A2','abababab-2222-4222-8222-000000000001','Coleta setor A','rejected','2026-09-27 09:10:00+00','2026-09-27 09:10:00+00'),
 ('collection-fixture-b1','B1','abababab-2222-4222-8222-000000000001','Coleta setor B','approved','2026-09-27 09:20:00+00','2026-09-27 09:20:00+00');
INSERT INTO public.promob_import_batches(id,general_lot_code,collection_snapshot_updated_at) VALUES
 ('dddddddd-2222-4222-8222-000000000001','General shared',now()),
 ('dddddddd-2222-4222-8222-000000000002','General outside',now());
INSERT INTO public.production_orders(id,order_code) VALUES
 ('eeeeeeee-2222-4222-8222-000000000001','Order shared'),
 ('eeeeeeee-2222-4222-8222-000000000002','Order outside');
INSERT INTO public.production_lots(id,order_id,lot_code,pcp_import_batch_id) VALUES
 ('ffffffff-2222-4222-8222-000000000001','eeeeeeee-2222-4222-8222-000000000001','Lot shared','dddddddd-2222-4222-8222-000000000001'),
 ('ffffffff-2222-4222-8222-000000000002','eeeeeeee-2222-4222-8222-000000000002','Lot outside','dddddddd-2222-4222-8222-000000000002');
INSERT INTO public.production_stage_readings(lot_id,tag_value,status,quantity,cell_name,machine_id,pipeline_version) VALUES
 ('ffffffff-2222-4222-8222-000000000001','A1','approved',7,'Coleta setor A','cccccccc-2222-4222-8222-000000000001',3),
 ('ffffffff-2222-4222-8222-000000000001','A2','approved',3,'Coleta setor A ','cccccccc-2222-4222-8222-000000000002',3),
 ('ffffffff-2222-4222-8222-000000000001','A3','rejected',2,'Coleta setor A','cccccccc-2222-4222-8222-000000000001',3),
 ('ffffffff-2222-4222-8222-000000000001','B1','approved',500,'Coleta setor B','cccccccc-2222-4222-8222-000000000003',3),
 ('ffffffff-2222-4222-8222-000000000002','B2','approved',900,'Coleta setor B','cccccccc-2222-4222-8222-000000000003',3);
INSERT INTO public.production_cell_active_contexts(cell_id,cell_name,step_code,machine_id,active_lot_id,active_lot_code,active_pcp_import_batch_id,active_general_lot_code) VALUES
 ('bbbbbbbb-2222-4222-8222-000000000001','Coleta setor A','cnc','cccccccc-2222-4222-8222-000000000001','ffffffff-2222-4222-8222-000000000001','Lot shared','dddddddd-2222-4222-8222-000000000001','General shared');
INSERT INTO private.collection_shared_batch_stage_snapshots(pcp_import_batch_id,step_code,expected_count,approved_count,pending_count,rejected_count,rework_count,replacement_count,state_version,source_batch_updated_at,snapshot_at)
 VALUES ('dddddddd-2222-4222-8222-000000000001','cnc',100000,90000,10000,500,0,0,1,now(),now());
INSERT INTO public.production_cell_lot_states(lot_id,cell_name,step_code,expected_count,approved_count) VALUES
 ('ffffffff-2222-4222-8222-000000000001','Coleta setor A','cnc',100000,90000);
SET LOCAL session_replication_role=origin;

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT public.save_sector_v1(jsonb_build_object('name','Collection sector A','cell_ids',jsonb_build_array('bbbbbbbb-2222-4222-8222-000000000001'),
 'operator_ids','[]'::jsonb,'profile_ids',jsonb_build_array('aaaaaaaa-2222-4222-8222-000000000002')));
SELECT public.save_sector_v1(jsonb_build_object('name','Collection sector B','cell_ids',jsonb_build_array('bbbbbbbb-2222-4222-8222-000000000002'),
 'operator_ids','[]'::jsonb,'profile_ids',jsonb_build_array('aaaaaaaa-2222-4222-8222-000000000003')));
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000002',true);
SELECT pg_temp.assert_true((public.get_collection_dashboard_snapshot_v2('Coleta setor A ',null,null,'dddddddd-2222-4222-8222-000000000001',null,now())->>'approved')::bigint=90000,'preparation preserves legacy shared-cache DTO');
SELECT pg_temp.assert_true((public.get_operator_shift_kpis_v2('fixture-session-token'::text,'2026-09-27 10:00:00+00')->>'approved')::integer=2,'preparation preserves legacy operator shift total');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000001',true);
SELECT public.activate_sector_access_v1();
SELECT pg_temp.assert_true((public.get_collection_dashboard_snapshot_v2('Coleta setor A ',null,null,'dddddddd-2222-4222-8222-000000000001',null,now())->>'approved')::bigint=90000,'admin keeps existing shared-cache DTO after activation');

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000002',true);
SELECT public.get_collection_dashboard_snapshot_v2(' COLETA  SETOR A ','cccccccc-2222-4222-8222-000000000001',null,null,null,now()) AS machine_snapshot \gset
SELECT pg_temp.assert_true(:'machine_snapshot'::jsonb @> '{"approved":7,"rejected":2,"expected":null,"pending":null,"rework":null,"replacement":null,"metrics_scope":"cell_recorded_volume_v1","planning_status":"no_cell_allocation"}','machine scope, actual volumes and unknown cell plan');
SELECT pg_temp.assert_true((public.get_collection_dashboard_snapshot_v3('Coleta setor A',null,null::uuid,'dddddddd-2222-4222-8222-000000000001',null,now())->>'approved')::bigint=10,'UUID v3 sums authorized cell only');
SELECT pg_temp.assert_true((public.get_collection_dashboard_snapshot_v3('Coleta setor A',null,null::text,'dddddddd-2222-4222-8222-000000000001',null,now())->'shift_kpis'->>'success')::boolean,'token v3 retains shift DTO');
SELECT pg_temp.assert_true(public.get_collection_dashboard_snapshot_v3('Coleta setor A',null,'invalid-token'::text,null,null,now())->'shift_kpis' @> '{"success":false,"reason_code":"OPERATOR_SESSION_INVALID","approved":null}','invalid operator token does not expose counters');
SELECT pg_temp.assert_true(public.get_collection_dashboard_snapshot_v3('Coleta setor A',null,'fixture-session-token'::text,null,null,'2026-09-27 10:00:00+00')->'shift_kpis' @> '{"success":true,"is_inside_shift":true,"approved":1,"rejected":1}', 'valid token shift counts only requested cell');
SELECT pg_temp.assert_true(public.get_operator_shift_kpis_v2('fixture-session-token'::text,'2026-09-27 10:00:00+00') @> '{"approved":1,"rejected":1}','direct token shift filters unauthorized cells');
SELECT pg_temp.assert_true(public.get_operator_shift_kpis_v2('abababab-2222-4222-8222-000000000001'::uuid,'2026-09-27 10:00:00+00') @> '{"approved":1,"rejected":1}','direct UUID shift filters unauthorized cells');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_cell_lot_states),'global projection cannot be read directly');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor B',null,null,null,null,now())$$,'other sector cell');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A','cccccccc-2222-4222-8222-000000000003',null,null,null,now())$$,'machine belongs to other cell');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,null,'ffffffff-2222-4222-8222-000000000002',now())$$,'other sector lot');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,null,'ffffffff-2222-4222-8222-000000000009',now())$$,'unknown lot fails closed');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,'dddddddd-2222-4222-8222-000000000002','ffffffff-2222-4222-8222-000000000001',now())$$,'mismatched batch and lot');

SELECT public.get_collection_context_summary('ffffffff-2222-4222-8222-000000000001',null) AS scoped_context \gset
SELECT pg_temp.assert_true(:'scoped_context'::jsonb @> '{"metrics_scope":"authorized_cells_recorded_volume_v1","lot":{"approved_quantity":10,"rejected_quantity":2,"planned_quantity":null,"progress_percent":null},"lotProgress":{"completed":10,"total":null,"percent":null}}','context returns authorized volume without global progress');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_context_summary('ffffffff-2222-4222-8222-000000000002',null)$$,'context other sector lot');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_context_summary(null,'eeeeeeee-2222-4222-8222-000000000002')$$,'context other sector order');
SELECT pg_temp.assert_true(public.get_collection_context_summary(null,null) @> '{"contextFound":false,"metrics_scope":"authorized_cells_recorded_volume_v1"}','empty context does not discover arbitrary lot');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000003',true);
SELECT pg_temp.assert_true(public.get_collection_dashboard_snapshot_v3('Coleta setor B',null,'fixture-session-token'::text,null,null,'2026-09-27 10:00:00+00')->'shift_kpis' @> '{"success":false,"reason_code":"OPERATOR_SESSION_INVALID","approved":null}', 'another profile cannot reuse valid operator token');
SELECT pg_temp.assert_true((public.get_collection_dashboard_snapshot_v2('Coleta setor B',null,null,null,'ffffffff-2222-4222-8222-000000000001',now())->>'approved')::bigint=500,'viewer with explicit grant can use own collection cell');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,null,null,now())$$,'viewer cannot use other sector');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000004',true);
SELECT pg_temp.expect_denied($$SELECT public.get_operator_shift_kpis_v2('fixture-session-token'::text,now())$$,'unassigned profile shift denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,null,null,now())$$,'unassigned profile snapshot denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_context_summary('ffffffff-2222-4222-8222-000000000001',null)$$,'unassigned context denied');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-2222-4222-8222-000000000005',true);
SELECT pg_temp.expect_denied($$SELECT public.get_operator_shift_kpis_v2('fixture-session-token'::text,now())$$,'inactive profile shift denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Coleta setor A',null,null,null,null,now())$$,'inactive admin snapshot denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_context_summary('ffffffff-2222-4222-8222-000000000001',null)$$,'inactive admin context denied');
RESET ROLE;
ROLLBACK;
