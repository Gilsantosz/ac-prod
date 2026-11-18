SET fixture.sector='11111111-1111-4111-8111-111111111111';
-- Configuração: frequência, tipos, severidades, item acompanhado.
DO $$ DECLARE base jsonb:='{"name":"Alertas","recipient":{"kind":"contact","id":"22222222-2222-4222-8222-222222222222"},"cells":["Corte"],"shifts":["1º Turno","2º Turno","3º Turno"],
 "reportType":"system_alerts","frequency":"every_15_minutes","timeLocal":"00:00","timezone":"America/Sao_Paulo","dateMode":"current_day","enabled":true,
 "alertSeverities":["high","critical"],"alertTypes":["pending_replacement","late_lot"]}'; s jsonb; bad boolean; t jsonb; BEGIN
 IF private.whatsapp_next_run(base,'2026-11-17T10:07:00Z')<>'2026-11-17T10:15:00Z'::timestamptz OR private.whatsapp_next_run(base,'2026-11-17T10:15:00Z')<>'2026-11-17T10:30:00Z'::timestamptz THEN RAISE EXCEPTION 'quarter-hour window'; END IF;
 s:=public.fixture_save(base)->'schedule';
 INSERT INTO public.fixture_state VALUES('alerts_schedule',(s->>'id')::uuid,s);
 IF s->>'frequency'<>'every_15_minutes' OR (s->>'nextRunAt')::timestamptz<=now() OR (s->>'nextRunAt')::timestamptz>now()+interval '15 minutes' THEN RAISE EXCEPTION 'alerts schedule window'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(base||'{"frequency":"daily","timeLocal":"08:00"}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CONFIGURATION_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'alerts accepted daily frequency'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(base||'{"reportType":"production_goals"}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_CONFIGURATION_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'regular report accepted 15-minute frequency'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(base||'{"alertSeverities":["panic"]}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ALERTS_SELECTION_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'unknown severity accepted'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_save(base||'{"alertTypes":[]}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_ALERTS_SELECTION_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'empty alert types accepted'; END IF;
 t:='{"name":"Pedido 780001","recipient":{"kind":"contact","id":"33333333-3333-4333-8333-333333333333"},"cells":["Bordo","Corte"],"shifts":["1º Turno","2º Turno","3º Turno"],
  "reportType":"item_tracking","frequency":"every_15_minutes","timeLocal":"00:00","timezone":"America/Sao_Paulo","dateMode":"current_day","enabled":true,
  "tracking":{"kind":"order","batchId":"44444444-4444-4444-8444-444444444444","orderNumber":"780001","label":"Pedido 780001 · Lote 14001"}}';
 s:=public.fixture_admin_save(t)->'schedule';
 INSERT INTO public.fixture_state VALUES('tracking_schedule',(s->>'id')::uuid,s);
 bad:=false; BEGIN PERFORM public.fixture_admin_save(t||'{"tracking":{"kind":"batch","batchId":"45454545-4545-4545-8545-454545454545","label":"Outro setor"}}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_TRACKING_NOT_FOUND' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'tracking crossed sector'; END IF;
 bad:=false; BEGIN PERFORM public.fixture_admin_save(t||'{"tracking":{"kind":"piece","label":"x"}}'); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_TRACKING_INVALID' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'tracking without piece accepted'; END IF;
 IF jsonb_array_length(public.whatsapp_tracking_search_v1('abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111','7800')->'orders')<>1
  OR jsonb_array_length(public.whatsapp_tracking_search_v1('abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111','99')->'batches')<>0
  OR jsonb_array_length(public.whatsapp_tracking_search_v1('abababab-abab-4bab-8bab-abababababab','11111111-1111-4111-8111-111111111111','p3')->'pieces')<>1 THEN RAISE EXCEPTION 'tracking search scope'; END IF;
 IF has_function_privilege('authenticated','public.whatsapp_realtime_source_v1(uuid)','EXECUTE') OR has_function_privilege('anon','public.whatsapp_tracking_search_v1(uuid,uuid,text)','EXECUTE') THEN RAISE EXCEPTION 'realtime API exposed'; END IF;
END $$;

-- Alertas: só a janela desde a execução anterior, tipos, severidades e células do contato.
UPDATE private.whatsapp_report_schedules SET next_run_at=date_bin(interval '15 minutes',now(),timestamptz '2000-01-01') WHERE id=(SELECT id FROM public.fixture_state WHERE name='alerts_schedule');
INSERT INTO public.alert_logs(sector_id,severity,cell,message,created_at,metadata) SELECT '11111111-1111-4111-8111-111111111111',sev,cell,msg,date_bin(interval '15 minutes',now(),timestamptz '2000-01-01')-age,jsonb_build_object('type',kind,'rule_name',rule)
FROM (VALUES('high','Corte','Reposição pendente da peça P3',interval '5 minutes','pending_replacement','Reposição solicitada'),
 ('critical','Corte','Lote 14001 com entrega vencida',interval '1 minute','late_lot','Lote com entrega vencida'),
 ('warning','Corte','Peça especial aguardando',interval '2 minutes','special_piece','Peça especial'),
 ('high','Bordo','Reposição de outra célula',interval '3 minutes','pending_replacement','Reposição solicitada'),
 ('high','Corte','Alerta antigo fora da janela',interval '40 minutes','pending_replacement','Reposição solicitada')) v(sev,cell,msg,age,kind,rule);
INSERT INTO public.alert_logs(sector_id,severity,cell,message,created_at,metadata) VALUES('99999999-9999-4999-8999-999999999999','critical','Corte','Outro setor',date_bin(interval '15 minutes',now(),timestamptz '2000-01-01')-interval '1 minute','{"type":"late_lot"}');
DO $$ DECLARE lock_id uuid:=gen_random_uuid(); parent uuid; child uuid; src jsonb; BEGIN
 parent:=(public.claim_whatsapp_report_runs_v1(lock_id)->0->>'id')::uuid;
 IF parent IS NULL THEN RAISE EXCEPTION 'alerts occurrence not claimed'; END IF;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 src:=public.whatsapp_realtime_source_v1(child);
 IF src->>'kind'<>'system_alerts' OR (src->>'total')::int<>2 OR src->'alerts'->0->>'severity'<>'critical' OR src->'alerts'->1->>'message'<>'Reposição pendente da peça P3'
  OR src::text LIKE '%Outro setor%' OR src::text LIKE '%outra célula%' OR src::text LIKE '%especial%' OR src::text LIKE '%antigo%' THEN RAISE EXCEPTION 'alert filter %',src; END IF;
 IF (src->>'to')::timestamptz-(src->>'from')::timestamptz<>interval '15 minutes' THEN RAISE EXCEPTION 'first window'; END IF;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"skipped","error":"REPORT_NO_ALERTS"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
END $$;

-- Acompanhamento: etapas na ordem do roteiro, sem reposições; repete só se mudar.
CREATE FUNCTION pg_temp.tracking_occurrence(body text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE lock_id uuid:=gen_random_uuid(); parent uuid; child uuid; r private.whatsapp_report_runs; result jsonb; BEGIN
 UPDATE private.whatsapp_report_schedules SET next_run_at=coalesce((SELECT max(scheduled_for)+interval '15 minutes' FROM private.whatsapp_report_runs WHERE schedule_id=s.id),date_bin(interval '15 minutes',now(),timestamptz '2000-01-01')-interval '1 hour')
  FROM (SELECT id FROM public.fixture_state WHERE name='tracking_schedule') s WHERE private.whatsapp_report_schedules.id=s.id;
 parent:=(public.claim_whatsapp_report_runs_v1(lock_id)->0->>'id')::uuid;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=child;
 result:=public.whatsapp_report_run_v1('freeze',child,lock_id,jsonb_build_object('draft',jsonb_build_object('id',r.id,'actor',r.actor_id,'sector',r.sector_id,'name',r.target->>'name','phone',r.target->>'phone','text',body,
  'selection',jsonb_build_object('date',((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date)::text,'cells',r.target->'cells','shifts',r.config->'shifts','contactId',r.target->>'id','reportType','item_tracking'))));
 IF result->>'status'='queued' THEN PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"sent"}'); END IF;
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 RETURN result->>'status';
END $$;
DO $$ DECLARE lock_id uuid:=gen_random_uuid(); parent uuid; child uuid; src jsonb; BEGIN
 UPDATE private.whatsapp_report_schedules SET next_run_at=date_bin(interval '15 minutes',now(),timestamptz '2000-01-01')-interval '2 hours' WHERE id=(SELECT id FROM public.fixture_state WHERE name='tracking_schedule');
 parent:=(public.claim_whatsapp_report_runs_v1(lock_id)->0->>'id')::uuid;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 src:=public.whatsapp_realtime_source_v1(child);
 IF src->>'kind'<>'item_tracking' OR (src->>'planned')::int<>6 OR (src->>'completed')::int<>2 OR src->'item'->>'orderNumber'<>'780001' OR src->'item'->>'lotCode'<>'14001'
  OR (SELECT string_agg(x->>'code',',') FROM jsonb_array_elements(src->'stages') x)<>'cut,edge,drill,separation,packaging'
  OR src->'stages'->1->>'completed'<>'4' OR src->'stages'->1->>'name'<>'Bordo' OR src->'stages'->2->>'completed'<>'2' THEN RAISE EXCEPTION 'tracking source %',src; END IF;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"skipped","error":"REPORT_TRACKING_EMPTY"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
 IF pg_temp.tracking_occurrence('Bordo 4/6')<>'queued' THEN RAISE EXCEPTION 'first tracking not queued'; END IF;
 IF pg_temp.tracking_occurrence('Bordo 4/6')<>'skipped' THEN RAISE EXCEPTION 'unchanged tracking resent'; END IF;
 IF (SELECT error FROM private.whatsapp_report_runs WHERE parent_id IS NOT NULL AND schedule_id=(SELECT id FROM public.fixture_state WHERE name='tracking_schedule') ORDER BY scheduled_for DESC LIMIT 1)<>'REPORT_NO_CHANGES' THEN RAISE EXCEPTION 'unchanged reason'; END IF;
 IF pg_temp.tracking_occurrence('Bordo 5/6')<>'queued' THEN RAISE EXCEPTION 'changed tracking not queued'; END IF;
END $$;

-- Escopo parcial não recebe acompanhamento do roteiro inteiro.
DO $$ DECLARE lock_id uuid:=gen_random_uuid(); parent uuid; child uuid; bad boolean:=false; BEGIN
 UPDATE private.whatsapp_report_schedules SET config=config||'{"recipient":{"kind":"contact","id":"22222222-2222-4222-8222-222222222222"},"cells":["Corte"]}',next_run_at=now()-interval '1 minute'
  WHERE id=(SELECT id FROM public.fixture_state WHERE name='tracking_schedule');
 parent:=(public.claim_whatsapp_report_runs_v1(lock_id)->0->>'id')::uuid;
 child:=(public.whatsapp_report_run_v1('children',parent,lock_id)->'children'->0->>'id')::uuid;
 BEGIN PERFORM public.whatsapp_realtime_source_v1(child); EXCEPTION WHEN OTHERS THEN IF SQLERRM<>'REPORT_LOT_FULL_SCOPE_REQUIRED' THEN RAISE; END IF; bad:=true; END;
 IF NOT bad THEN RAISE EXCEPTION 'partial scope tracked whole route'; END IF;
 PERFORM public.whatsapp_report_run_v1('result',child,lock_id,'{"status":"blocked","error":"REPORT_LOT_FULL_SCOPE_REQUIRED"}');
 PERFORM public.whatsapp_report_run_v1('release',parent,lock_id);
END $$;
SELECT 'REALTIME_WHATSAPP_ASSERTIONS_OK';
