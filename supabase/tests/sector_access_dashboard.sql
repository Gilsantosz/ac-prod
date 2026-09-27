-- Run against an isolated schema clone after sector_access_dashboard migration.
-- Fixtures and permission changes are rolled back. Never requires production data.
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

CREATE FUNCTION pg_temp.expect_failure(statement text,expected_state text,label text) RETURNS void
LANGUAGE plpgsql AS $$ BEGIN
 BEGIN EXECUTE statement;
 EXCEPTION WHEN OTHERS THEN
  IF SQLSTATE=expected_state THEN RETURN; END IF;
  RAISE;
 END;
 RAISE EXCEPTION 'EXPECTED_FAILURE: %',label;
END; $$;

-- A schema-only clone omits ACLs. These reflect the existing app's authenticated
-- table surface; the tested authorization remains RLS and the RPC guards.
GRANT USAGE ON SCHEMA public,auth TO authenticated;
GRANT SELECT ON public.cells,public.operators,public.profiles,public.production_entries,
 public.production_daily_goals,public.workday_calendar,public.production_events,public.production_cell_lot_states,public.production_lot_stage_aggregates,public.production_lot_stage_counter_shards TO authenticated;
GRANT UPDATE ON public.profiles TO authenticated;

INSERT INTO auth.users(id,email) VALUES
 ('aaaaaaaa-1111-4111-8111-000000000001','sector-admin@example.invalid'),
 ('aaaaaaaa-1111-4111-8111-000000000002','sector-viewer-a@example.invalid'),
 ('aaaaaaaa-1111-4111-8111-000000000003','sector-viewer-b@example.invalid'),
 ('aaaaaaaa-1111-4111-8111-000000000004','sector-unassigned@example.invalid'),
 ('aaaaaaaa-1111-4111-8111-000000000005','sector-inactive@example.invalid');
INSERT INTO public.profiles(id,name,email,role,active,permissions) VALUES
 ('aaaaaaaa-1111-4111-8111-000000000001','Sector admin','sector-admin@example.invalid','admin',true,'{}'),
 ('aaaaaaaa-1111-4111-8111-000000000002','Sector A viewer','sector-viewer-a@example.invalid','manager',true,'{"view_dashboards":true,"view_cells":true,"view_collection":true,"view_operators":true,"view_traceability":true}'),
 ('aaaaaaaa-1111-4111-8111-000000000003','Sector B viewer','sector-viewer-b@example.invalid','viewer',true,'{"view_dashboards":true,"view_cells":true}'),
 ('aaaaaaaa-1111-4111-8111-000000000004','No explicit sector','sector-unassigned@example.invalid','manager',true,'{"view_dashboards":true,"view_cells":true}'),
 ('aaaaaaaa-1111-4111-8111-000000000005','Inactive','sector-inactive@example.invalid','admin',false,'{}')
ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,role=excluded.role,active=excluded.active,permissions=excluded.permissions;
INSERT INTO public.cells(id,name) VALUES
 ('bbbbbbbb-1111-4111-8111-000000000001','Setor teste Furação '),
 ('bbbbbbbb-1111-4111-8111-000000000002','Setor teste Corte');
SELECT pg_temp.expect_failure($$INSERT INTO public.cells(name) VALUES ('  SETOR TESTE FURAÇÃO  ')$$,'23505','canonical cell collisions rejected');
INSERT INTO public.operators(id,name,profile_id) VALUES
 ('cccccccc-1111-4111-8111-000000000001','Operator A','aaaaaaaa-1111-4111-8111-000000000002'),
 ('cccccccc-1111-4111-8111-000000000002','Operator B','aaaaaaaa-1111-4111-8111-000000000003');
INSERT INTO public.production_entries(date,shift,cell,hour,produced) VALUES
 ('2026-09-27','1º Turno','Setor teste Furação','08:00',100),
 ('2026-09-27','1º Turno','Setor teste Corte','08:00',900);
INSERT INTO public.production_daily_goals(date,shift,cell_name,metric_unit,metric_unit_label,metric_name,capacity,target) VALUES
 ('2026-09-27','1º Turno','Setor teste Furação','pieces','peças','Peças',150,120),
 ('2026-09-27','1º Turno','Setor teste Corte','pieces','peças','Peças',1200,1000);
INSERT INTO public.workday_calendar(date,cell,is_workday) VALUES
 ('2026-09-27',null,false),('2026-09-28','',false),
 ('2026-09-29','Setor teste Furação',true),('2026-09-29','Setor teste Corte',false);

INSERT INTO public.production_orders(id,order_code) VALUES ('eeeeeeee-1111-4111-8111-000000000001','Sector test shared order');
INSERT INTO public.production_lots(id,order_id,lot_code) VALUES ('dddddddd-1111-4111-8111-000000000001','eeeeeeee-1111-4111-8111-000000000001','Sector test shared lot');
INSERT INTO public.production_cell_lot_states(lot_id,cell_name,step_code,expected_count,approved_count) VALUES
 ('dddddddd-1111-4111-8111-000000000001','Setor teste Furação','drill',100000,90000);
INSERT INTO public.production_lot_stage_aggregates(lot_id,step_code,approved_count) VALUES
 ('dddddddd-1111-4111-8111-000000000001','drill',90000);
INSERT INTO public.production_lot_stage_counter_shards(lot_id,step_code,shard_number,approved_count) VALUES
 ('dddddddd-1111-4111-8111-000000000001','drill',0,90000);

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000001',true);
SELECT set_config('request.jwt.claim.role','authenticated',true);
SET LOCAL ROLE authenticated;
SELECT pg_temp.assert_true(jsonb_array_length(public.list_sectors_v1())=0,'admin before any sector');
SELECT pg_temp.assert_true(private.sector_is_admin(),'active admin');
SELECT pg_temp.assert_true((public.get_sector_access_status_v1()->>'enforced')::boolean=false,'installation starts in preparation');
SELECT pg_temp.expect_failure('SELECT public.activate_sector_access_v1()','22023','activation requires complete setup');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000004',true);
SELECT pg_temp.assert_true(public.current_profile_has_global_cell_access(),'preparation preserves legacy manager scope');
SELECT pg_temp.assert_true((SELECT sum(produced)=1000 FROM public.production_entries),'preparation preserves legacy production access');
SELECT private.assert_sector_global_read();
SELECT pg_temp.expect_denied('SELECT public.activate_sector_access_v1()','only administrator activates');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000001',true);

SELECT public.save_sector_v1(jsonb_build_object('name','Sector test A','cell_ids',jsonb_build_array('bbbbbbbb-1111-4111-8111-000000000001'),
 'operator_ids',jsonb_build_array('cccccccc-1111-4111-8111-000000000001'),
 'profile_ids',jsonb_build_array('aaaaaaaa-1111-4111-8111-000000000002'))) AS saved_a \gset
SELECT public.save_sector_v1(jsonb_build_object('name','Sector test B','cell_ids',jsonb_build_array('bbbbbbbb-1111-4111-8111-000000000002'),
 'operator_ids',jsonb_build_array('cccccccc-1111-4111-8111-000000000002'),
 'profile_ids',jsonb_build_array('aaaaaaaa-1111-4111-8111-000000000003'))) AS saved_b \gset
SELECT pg_temp.assert_true(jsonb_array_length(public.list_sectors_v1())=2,'admin all sectors');
SELECT pg_temp.expect_failure($$SELECT public.save_sector_v1('{"name":"Must rollback","cell_ids":["ffffffff-1111-4111-8111-000000000001"],"operator_ids":[],"profile_ids":[]}')$$,'22023','invalid linked identity rejected atomically');
SELECT pg_temp.assert_true(jsonb_array_length(public.list_sectors_v1())=2,'invalid save leaves registry untouched');
SELECT pg_temp.assert_true((SELECT count(*)=2 FROM public.production_entries WHERE date='2026-09-27'),'admin all production');
SELECT pg_temp.assert_true((public.get_sector_options_v1()->'operators'->0) ? 'name','admin options');
SELECT pg_temp.assert_true(NOT ((public.get_sector_options_v1()->'operators'->0) ? 'pin_hash'),'options exclude operator secrets');
SELECT pg_temp.assert_true((public.get_sector_access_status_v1()->>'unassigned_profile_count')::integer=1,'activation preview counts accounts without scope');
SELECT pg_temp.assert_true((public.activate_sector_access_v1()->>'enforced')::boolean,'explicit activation confirmed');
SELECT pg_temp.assert_true((public.activate_sector_access_v1()->>'enforced')::boolean,'activation is idempotent');


SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000002',true);
SELECT pg_temp.assert_true(jsonb_array_length(public.list_sectors_v1())=1,'only granted sector');
SELECT pg_temp.assert_true(jsonb_array_length(public.list_sectors_v1()->0->'profile_ids')=0,'membership list hidden');
SELECT pg_temp.assert_true((SELECT count(*)=1 FROM public.cells),'view_cells cannot bypass sector');
SELECT pg_temp.assert_true((SELECT sum(produced)=100 FROM public.production_entries),'production outside sector hidden');
SELECT pg_temp.assert_true((SELECT sum(target)=120 FROM public.production_daily_goals),'goals same scope');
SELECT pg_temp.assert_true((SELECT count(*)=3 FROM public.workday_calendar),'own and global calendar only');
SELECT pg_temp.assert_true(public.profile_can_access_cell('  SETOR TESTE FURAÇÃO  '),'trim/case cell alias');
SELECT pg_temp.assert_true(NOT public.profile_can_access_cell('Setor teste Corte'),'other cell denied');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_cell_lot_states),'shared stage cache hidden despite authorized cell label');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_lot_stage_aggregates),'stage aggregates hidden');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_lot_stage_counter_shards),'stage shards hidden');
SELECT pg_temp.assert_true(NOT public.current_profile_has_global_cell_access(),'unscoped manager no global access');
SELECT pg_temp.expect_denied('SELECT public.get_sector_options_v1()','nonadmin cannot list all identities');
SELECT pg_temp.expect_denied($$SELECT public.save_sector_v1('{"name":"Unauthorized","cell_ids":[],"operator_ids":[],"profile_ids":[]}')$$,'nonadmin cannot grant access');
SELECT pg_temp.expect_denied($$INSERT INTO public.sector_profiles(sector_id,profile_id) VALUES(gen_random_uuid(),auth.uid())$$,'membership direct write denied');
SELECT pg_temp.expect_denied('SELECT public.get_general_lot_tracking(NULL,25)','global tracking denied');
SELECT pg_temp.expect_denied('SELECT public.get_general_lot_tracking_base(NULL,25)','base tracking denied');
SELECT pg_temp.expect_denied('SELECT public.get_general_lot_tracking_bundle_v1(NULL,25)','bundle tracking denied');
SELECT pg_temp.expect_denied('SELECT public.get_lot_route_stage_progress(NULL)','stage aggregate denied');
SELECT pg_temp.expect_denied('SELECT public.get_lot_route_completion_metrics(NULL)','completion aggregate denied');
SELECT pg_temp.expect_denied('SELECT public.get_lot_route_metrics_bundle_v1(NULL)','route bundle denied');
SELECT pg_temp.expect_denied('SELECT public.get_authorized_tracking_group_snapshots(ARRAY[]::uuid[])','cache direct denied');
SELECT pg_temp.expect_denied('SELECT public.get_traceability_piece_groups_v1(ARRAY[]::uuid[])','group aggregate denied');
SELECT pg_temp.expect_denied('SELECT public.get_collection_context_summary(NULL,NULL)','legacy context denied');
SELECT pg_temp.expect_denied('SELECT public.get_cover_progress(NULL)','legacy cover denied');
SELECT pg_temp.expect_denied('SELECT public.calcular_integridade_do_lote(NULL)','legacy integrity denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v2('Setor teste Furação',NULL,NULL,NULL,NULL,now())$$,'collection v2 shared stage denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v3('Setor teste Furação',NULL,NULL::uuid,NULL,NULL,now())$$,'collection v3 shared stage denied');
SELECT pg_temp.expect_denied($$SELECT public.get_collection_dashboard_snapshot_v3('Setor teste Furação',NULL,NULL::text,NULL,NULL,now())$$,'collection v3 token overload denied');
SELECT pg_temp.expect_denied('SELECT private.assert_collection_read_scope(NULL,NULL)','collection global denied');
SELECT private.assert_collection_read_scope(NULL,'Setor teste Furação');
SELECT pg_temp.expect_denied($$SELECT private.assert_collection_read_scope(NULL,'Setor teste Corte')$$,'collection other cell denied');

-- Profile security trigger must also prevent upgrading oneself to admin.
DO $$ BEGIN
 BEGIN UPDATE public.profiles SET role='admin' WHERE id=auth.uid();
 EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE '%só podem ser alterados%' THEN RETURN; END IF;
  RAISE;
 END;
 RAISE EXCEPTION 'PROFILE_PRIVILEGE_ESCALATION_ALLOWED';
END; $$;
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000004',true);
SELECT pg_temp.assert_true(public.list_sectors_v1()='[]'::jsonb,'no implicit manager grant');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_entries),'unassigned no production');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.workday_calendar),'unassigned no global calendar');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000005',true);
SELECT pg_temp.assert_true(public.list_sectors_v1()='[]'::jsonb,'inactive admin no scope');
SELECT pg_temp.assert_true(NOT private.sector_is_admin(),'inactive admin denied');
SELECT pg_temp.expect_denied('SELECT public.get_sector_options_v1()','inactive admin options denied');

SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000001',true);
SELECT public.save_sector_v1(jsonb_build_object('id', :'saved_a'::jsonb->>'id','name','Sector test A','active',false,
 'expected_updated_at', :'saved_a'::jsonb->>'updated_at',
 'cell_ids',jsonb_build_array('bbbbbbbb-1111-4111-8111-000000000001'),
 'operator_ids',jsonb_build_array('cccccccc-1111-4111-8111-000000000001'),
 'profile_ids',jsonb_build_array('aaaaaaaa-1111-4111-8111-000000000002')));
SELECT pg_temp.expect_failure(format('SELECT public.save_sector_v1(%L::jsonb)',jsonb_build_object(
 'id', :'saved_a'::jsonb->>'id','name','Stale edit','expected_updated_at', :'saved_a'::jsonb->>'updated_at',
 'cell_ids','[]'::jsonb,'operator_ids','[]'::jsonb,'profile_ids','[]'::jsonb)::text),'40001','stale edit cannot remove access links');
SELECT set_config('request.jwt.claim.sub','aaaaaaaa-1111-4111-8111-000000000002',true);
SELECT pg_temp.assert_true(public.list_sectors_v1()='[]'::jsonb,'deactivation immediate');
SELECT pg_temp.assert_true((SELECT count(*)=0 FROM public.production_entries),'deactivated sector production revoked');
RESET ROLE;
ROLLBACK;
