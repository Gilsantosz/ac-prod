\set ON_ERROR_STOP on
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
INSERT INTO test.state VALUES('solo',public.operator_login_v2('alice','fixture-a','device-main'));
SELECT test.ok((test.val('solo')->>'success')::boolean,'solo login unchanged');
INSERT INTO test.state VALUES('invalid',public.operator_team_login_v1('alice','fixture-a','device-main','[{"login_name":"bob","registration":"incorrect"}]'));
SELECT test.ok(NOT (test.val('invalid')->>'success')::boolean,'bad teammate credential denied');
SELECT test.ok(EXISTS(SELECT 1 FROM public.operator_sessions WHERE id=(test.val('solo')->>'session_id')::uuid AND ended_at IS NULL),'failed team creation preserves former solo session');
SELECT test.ok(NOT (public.operator_team_login_v1('alice','fixture-a','device-main','[{"login_name":"alice","registration":"fixture-a"}]')->>'success')::boolean,'duplicate leader rejected');
SELECT test.ok(NOT (public.operator_team_login_v1('alice','fixture-a','device-main','[{"login_name":"bob","registration":"fixture-b"},{"login_name":"bob","registration":"fixture-b"}]')->>'success')::boolean,'duplicate teammate rejected');
SELECT test.ok(NOT (public.operator_team_login_v1('bob','fixture-b','device-other','[{"login_name":"davi","registration":"fixture-d"}]')->>'success')::boolean,'no common cell rejected');
INSERT INTO test.state VALUES('duo',public.operator_team_login_v1('alice','fixture-a','device-main','[{"login_name":"bob","registration":"fixture-b"}]'));
SELECT test.ok((test.val('duo')->>'success')::boolean,'duo created');
SELECT test.ok(jsonb_array_length(test.val('duo')->'operator'->'cells')=1,'cell options intersect every member');
SELECT test.ok(jsonb_array_length(test.val('duo')->'operator'->'machines')=1,'machine options intersect explicit restrictions');
SELECT test.ok(jsonb_array_length(test.val('duo')->'team'->'members')=2,'two identities in roster');
SELECT test.ok((test.val('duo')->'team')::text NOT LIKE '%fixture-%','roster contains no credentials');
SELECT test.ok((SELECT count(*)=1 FROM public.collection_work_teams),'one immutable team per session');
SELECT test.ok(EXISTS(SELECT 1 FROM public.operator_sessions WHERE id=(test.val('solo')->>'session_id')::uuid AND ended_at IS NOT NULL),'successful team login closes previous station session');
SELECT test.ok((public.set_collection_team_context_v1(test.val('duo')->>'session_token','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Coletor Chão de Fábrica')->>'success')::boolean,'duo binds authorized workstation');
SELECT test.ok((SELECT cell_name='Corte' AND machine_name='Corte 1' FROM public.collection_work_teams WHERE id=(test.val('duo')->'team'->>'id')::uuid),'workstation mirrored in team record');
SELECT test.expect_error($q$select public.set_collection_team_context_v1(test.val('duo')->>'session_token','20000000-0000-4000-8000-000000000002','30000000-0000-4000-8000-000000000003','Outro')$q$,'P0001','team workstation immutable');
SELECT test.expect_error($q$select public.operator_login_v2('bob','fixture-b','device-other')$q$,'P0001','solo session cannot overlap an active team');
SELECT test.ok(NOT (public.operator_team_login_v1('carol','fixture-c','device-third','[{"login_name":"bob","registration":"fixture-b"}]')->>'success')::boolean,'shared member cannot join second team');
SELECT test.expect_error($q$update public.collection_work_teams set members='[]'$q$,'42501','direct team mutations denied');
SELECT test.expect_error($q$insert into public.collection_work_teams default values$q$,'42501','direct forged team insert denied');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000002',false);
SELECT test.expect_error($q$select public.set_collection_team_context_v1(test.val('duo')->>'session_token','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Corte')$q$,'42501','different auth account cannot use team token');
SELECT test.ok((SELECT count(*)=1 FROM public.collection_work_teams),'authorized cell can read team metadata');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
SELECT test.ok((SELECT count(*)=0 FROM public.collection_work_teams),'other cell cannot read team metadata');
RESET ROLE;
UPDATE public.operator_sessions SET expires_at=clock_timestamp()+interval '1 day' WHERE id=(test.val('duo')->>'session_id')::uuid;
SELECT test.ok((SELECT s.expires_at=t.session_cap FROM public.operator_sessions s JOIN public.collection_work_teams t ON s.id=t.operator_session_id),'heartbeat cannot extend team beyond shared session cap');
-- Entries mirror real ingress/projection contracts: one quantity with original
-- event session; volume writes link the confirmed session through metadata.
INSERT INTO public.production_entries(id,client_event_id,date,cell,produced,operator_id) VALUES
('50000000-0000-4000-8000-000000000001','fixture-scan',date_trunc('month',current_date)::date,'Corte',100,'40000000-0000-4000-8000-000000000001'),
('50000000-0000-4000-8000-000000000002','fixture-volume',date_trunc('month',current_date)::date,'Corte',40,'40000000-0000-4000-8000-000000000001'),
('50000000-0000-4000-8000-000000000003','fixture-legacy',date_trunc('month',current_date)::date,'Corte',30,'40000000-0000-4000-8000-000000000001'),
('50000000-0000-4000-8000-000000000004','fixture-unknown',date_trunc('month',current_date)::date,'Corte',20,NULL);
INSERT INTO public.production_collection_events(client_event_id,operator_session_id,cell_name,result_status) VALUES('fixture-scan',(test.val('duo')->>'session_id')::uuid,'Corte','approved');
INSERT INTO public.manual_production_records(production_entry_id,cell_name,metadata) VALUES('50000000-0000-4000-8000-000000000002','Corte',jsonb_build_object('operator_session_id',test.val('duo')->>'session_id'));
INSERT INTO public.production_entries(date,cell,produced,approval_status) VALUES(date_trunc('month',current_date)::date,'Corte',9000,'cancelled');
-- Second insert of the SAME collection event cannot create a second production.
INSERT INTO public.production_entries(client_event_id,date,cell,produced) VALUES('fixture-scan',current_date,'Corte',100) ON CONFLICT(client_event_id) DO NOTHING;
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',false);
INSERT INTO test.state VALUES('ranking',public.get_gamification_production_v1(date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month')::date));
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=190 FROM jsonb_array_elements(test.val('ranking')->'groups') g),'single ledger quantity conserved; cancelled and duplicate excluded');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=140 FROM jsonb_array_elements(test.val('ranking')->'groups') g WHERE jsonb_array_length(g->'member_ids')=2),'scan and manual volume credited to same duo');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=30 FROM jsonb_array_elements(test.val('ranking')->'groups') g WHERE jsonb_array_length(g->'member_ids')=1),'legacy identity remains solo without fabricated partner');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=20 FROM jsonb_array_elements(test.val('ranking')->'groups') g WHERE jsonb_array_length(g->'member_ids')=0),'unknown identity remains unattributed');
SELECT test.ok((public.get_collection_event_teams_v1(ARRAY['fixture-scan'])->'fixture-scan'->>'member_count')::int=2,'history batch includes roster');
SELECT test.ok(public.get_collection_event_teams_v1(array_fill('fixture-scan'::text,ARRAY[101]))='{}'::jsonb,'history batch bounded');
SELECT test.ok((public.logout_operator_session(test.val('duo')->>'session_token)->>'success')::boolean,'team leader logout works');
SELECT test.ok((SELECT ended_at IS NOT NULL FROM public.collection_work_teams WHERE id=(test.val('duo')->'team'->>'id')::uuid),'logout closes active team');
-- Reversal of leader order must not change the team key.
INSERT INTO test.state VALUES('reverse',public.operator_team_login_v1('bob','fixture-b','device-main','[{"login_name":"alice","registration":"fixture-a"}]'));
SELECT test.ok((test.val('reverse')->>'success')::boolean,'same composition can start later with different leader');
SELECT public.set_collection_team_context_v1(test.val('reverse')->>'session_token','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Coletor Chão de Fábrica')->>'success';
SELECT test.ok((SELECT count(DISTINCT member_ids)=1 FROM public.collection_work_teams),'canonical member key independent of login order');
SELECT public.logout_operator_session(test.val('reverse')->>'session_token')->>'success';
INSERT INTO test.state VALUES('trio',public.operator_team_login_v1('alice','fixture-a','device-main','[{"login_name":"bob","registration":"fixture-b"},{"login_name":"carol","registration":"fixture-c"}]'));
SELECT test.ok((test.val('trio')->>'success')::boolean AND jsonb_array_length(test.val('trio')->'team'->'members')=3,'three collaborators supported');
SELECT public.set_collection_team_context_v1(test.val('trio')->>'session_token','20000000-0000-4000-8000-000000000001','30000000-0000-4000-8000-000000000001','Coletor Chão de Fábrica')->>'success';
RESET ROLE;
-- A late offline projection explicitly refers to the ENDED duo, not the trio.
INSERT INTO public.production_entries(client_event_id,date,cell,produced,operator_id) VALUES('fixture-offline',date_trunc('month',current_date)::date,'Corte',10,'40000000-0000-4000-8000-000000000001');
INSERT INTO public.production_collection_events(client_event_id,operator_session_id,cell_name) VALUES('fixture-offline',(test.val('duo')->>'session_id')::uuid,'Corte');
INSERT INTO public.production_entries(client_event_id,date,cell,produced,operator_id) VALUES('fixture-trio',date_trunc('month',current_date)::date,'Corte',60,'40000000-0000-4000-8000-000000000001');
INSERT INTO public.production_collection_events(client_event_id,operator_session_id,cell_name) VALUES('fixture-trio',(test.val('trio')->>'session_id')::uuid,'Corte');
INSERT INTO public.production_entries(client_event_id,date,cell,produced,metric_unit,edge_meters) VALUES('fixture-decimal',date_trunc('month',current_date)::date,'Corte',12,'meters',12.75);
INSERT INTO public.production_entries(date,cell,produced,metric_unit,pieces_quantity) VALUES(date_trunc('month',current_date)::date,'Corte',5,'sheets',5);
INSERT INTO public.production_entries(date,cell,produced) SELECT date_trunc('month',current_date)::date,'Embalagem',1 FROM generate_series(1,2001);
SET ROLE authenticated;
INSERT INTO test.state VALUES('expanded',public.get_gamification_production_v1(date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month')::date));
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=150 FROM jsonb_array_elements(test.val('expanded')->'groups') g WHERE jsonb_array_length(g->'member_ids')=2),'offline keeps original duo even after trio login');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=60 FROM jsonb_array_elements(test.val('expanded')->'groups') g WHERE jsonb_array_length(g->'member_ids')=3),'trio receives only its own session production');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=12.75 FROM jsonb_array_elements(test.val('expanded')->'groups') g WHERE g->>'unit'='meters'),'decimal metres not rounded or mixed with pieces');
SELECT test.ok(NOT EXISTS(SELECT 1 FROM jsonb_array_elements(test.val('expanded')->'groups') g WHERE g->>'unit'='sheets'),'pieces do not become sheets without measurement');
SELECT test.ok((SELECT sum((g->>'quantity')::numeric)=2001 FROM jsonb_array_elements(test.val('expanded')->'groups') g WHERE g->>'cell'='Embalagem'),'monthly ranking includes more than 2000 entries');
SELECT test.ok(jsonb_array_length(test.val('expanded')->'active_teams')=1,'only non-ended trio appears active');
SELECT test.expect_error($q$select public.get_gamification_production_v1(current_date,current_date+32)$q$,'22023','query window bounded');
SELECT set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000003',false);
SELECT test.ok(jsonb_array_length(public.get_gamification_production_v1(date_trunc('month',current_date)::date,(date_trunc('month',current_date)+interval '1 month')::date)->'groups')=1,'RLS limits aggregation to authorized cell');
SELECT test.ok(public.get_collection_event_teams_v1(ARRAY['fixture-scan','fixture-trio'])='{}'::jsonb,'RLS protects direct history roster RPC');
RESET ROLE;
UPDATE public.operators SET active=false WHERE login_name='carol';
SELECT test.ok((SELECT ended_at IS NOT NULL FROM public.operator_sessions WHERE id=(test.val('trio')->>'session_id')::uuid),'deactivating additional member closes team session');
UPDATE public.profiles SET active=false WHERE id='10000000-0000-4000-8000-000000000003';
SET ROLE authenticated;
SELECT test.expect_error($q$select public.get_gamification_production_v1(current_date,current_date+1)$q$,'42501','inactive profile loses ranking access');
RESET ROLE;
SET ROLE anon;
SELECT public.get_collection_teams_release_v1()->>'ready' AS anonymous_marker_ready;
RESET ROLE;
SELECT test.ok(has_function_privilege('anon','public.get_collection_teams_release_v1()','EXECUTE'),'anonymous release marker enabled');
SELECT test.ok(NOT has_function_privilege('anon','public.operator_team_login_v1(text,text,text,jsonb)','EXECUTE'),'anonymous team login forbidden');
SELECT test.ok(NOT has_table_privilege('anon','public.collection_work_teams','SELECT'),'anonymous team roster forbidden');
SELECT test.ok(NOT has_function_privilege('anon','public.get_gamification_production_v1(date,date)','EXECUTE'),'anonymous ranking forbidden');
SELECT test.ok((SELECT count(*)>0 FROM public.system_audit_logs WHERE action='collection_team_started'),'crew creation audited');
SELECT test.ok((SELECT bool_and(metadata::text NOT LIKE '%fixture-a%' AND metadata::text NOT LIKE '%fixture-b%') FROM public.system_audit_logs),'audit contains no participant credentials');
-- Ready for a separate, real two-connection concurrency test.
UPDATE public.operator_sessions SET ended_at=clock_timestamp(),end_reason='fixture_reset' WHERE ended_at IS NULL;
UPDATE public.operators SET active=true;
CREATE FUNCTION test.concurrent_login(lead text,credential text,device text) RETURNS boolean LANGUAGE plpgsql AS $$ DECLARE result jsonb; BEGIN result:=public.operator_team_login_v1(lead,credential,device,'[{"login_name":"bob","registration":"fixture-b"}]'); RETURN (result->>'success')::boolean; EXCEPTION WHEN SQLSTATE 'P0001' THEN RETURN false; END $$;
SELECT count(*) AS passed_assertions FROM test.checks;
