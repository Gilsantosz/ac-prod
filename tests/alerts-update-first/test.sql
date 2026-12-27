-- Roteiro comum às três fotografias do teste (before / after / rolled_back).
-- Uso (run.sh): psql -v phase=<nome> -f test.sql
--
-- Cada "select t.pass(...)" / "select t.flush(...)" é uma instrução própria
-- (autocommit), portanto uma transação própria com now() próprio, como as
-- chamadas reais do PostgREST e do cron. Os instantes são trocados pelo número
-- da passada (t.pt) para que as duas fotografias sejam comparáveis linha a
-- linha, sem depender do relógio nem dos ids sorteados.
\set ON_ERROR_STOP on
\set QUIET on

CREATE SCHEMA IF NOT EXISTS t;
-- UNLOGGED: a contabilidade do teste não pode somar WAL à medição.
CREATE UNLOGGED TABLE IF NOT EXISTS t.pass_times (n int, ts timestamptz);
CREATE UNLOGGED TABLE IF NOT EXISTS t.snap (phase text, scen text, pass int, kind text, key text, data jsonb);
CREATE UNLOGGED TABLE IF NOT EXISTS t.results (phase text, scen text, pass int, result jsonb);
CREATE UNLOGGED TABLE IF NOT EXISTS t.metrics (phase text, scen text, k text, v numeric);
CREATE UNLOGGED TABLE IF NOT EXISTS t.lsn (label text, lsn pg_lsn, guard0 numeric, stmt0 numeric);

SELECT set_config('t.phase', :'phase', false) AS _ \gset
SELECT set_config('t.scen', 'init', false) AS _ \gset
SELECT set_config('t.snapshots', 'on', false) AS _ \gset

CREATE OR REPLACE FUNCTION t.pt(p_ts timestamptz) RETURNS int LANGUAGE sql STABLE
AS $$ SELECT min(n) FROM t.pass_times WHERE ts = p_ts $$;

-- Contexto de requisição: usuário autenticado + setor, ou o cron (sem nenhum).
CREATE OR REPLACE FUNCTION t.ctx(p_authenticated boolean, p_sector uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  PERFORM set_config('request.jwt.claim.sub', CASE WHEN p_authenticated THEN 'bbbbbbbb-0000-0000-0000-000000000001' ELSE '' END, false);
  PERFORM set_config('request.jwt.claim.role', CASE WHEN p_authenticated THEN 'authenticated' ELSE '' END, false);
  PERFORM set_config('app.sector', coalesce(p_sector::text, ''), false);
END $$;

CREATE OR REPLACE FUNCTION t.reset() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  TRUNCATE public.alert_action_history, public.alert_logs, public.production_realtime_counters,
           public.production_lots, public.sector_cells, public.cells, public.profiles,
           t.pass_times, t.lsn, private.ws_ownership, private.production_refresh_dirty_v1;
  TRUNCATE private.production_realtime_counter_deltas_v1 RESTART IDENTITY;
  INSERT INTO public.profiles VALUES ('bbbbbbbb-0000-0000-0000-000000000001', true);
  INSERT INTO public.cells (id, name) VALUES
    ('cccccccc-0000-0000-0000-000000000001', 'Corte'), ('cccccccc-0000-0000-0000-000000000002', 'Coladeira'),
    ('cccccccc-0000-0000-0000-000000000003', 'Furacao'), ('cccccccc-0000-0000-0000-000000000004', 'Montagem');
  INSERT INTO public.sector_cells VALUES
    ('aaaaaaaa-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-000000000001'),
    ('aaaaaaaa-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-000000000002'),
    ('aaaaaaaa-0000-0000-0000-0000000000a1', 'cccccccc-0000-0000-0000-000000000003'),
    ('aaaaaaaa-0000-0000-0000-0000000000a2', 'cccccccc-0000-0000-0000-000000000004');
  INSERT INTO public.production_lots VALUES ('11111111-0000-0000-0000-000000000001'), ('11111111-0000-0000-0000-000000000002');
END $$;

CREATE OR REPLACE FUNCTION t.al(p_sig text, p_cell text, p_msg text, p_sev text, p_type text, p_stage text)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object('signature', p_sig, 'cell', p_cell, 'message', p_msg, 'severity', p_sev,
    'metadata', jsonb_strip_nulls(jsonb_build_object('type', p_type, 'stage', p_stage, 'rule', p_sig)))) $$;

-- Fotografia normalizada: sem ids sorteados, sem relógio.
CREATE OR REPLACE FUNCTION t.snapshot(p_phase text, p_scen text, p_pass int) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.snap
  SELECT p_phase, p_scen, p_pass, 'alert', a.signature, jsonb_build_object(
    'cell', a.cell, 'message', a.message, 'severity', a.severity, 'metadata', a.metadata, 'source', a.source,
    'resolved', a.resolved, 'condition_active', a.condition_active, 'resolved_by', a.resolved_by,
    'resolution_source', a.resolution_source, 'resolution_note', a.resolution_note,
    'occurrence_count', a.occurrence_count, 'rule_id', a.rule_id, 'created_by', a.created_by,
    'date_is_today', a.date = current_date,
    'triggered_at', t.pt(a.triggered_at), 'first_triggered_at', t.pt(a.first_triggered_at),
    'last_detected_at', t.pt(a.last_detected_at), 'resolved_at', t.pt(a.resolved_at),
    'created_at', t.pt(a.created_at), 'updated_at', t.pt(a.updated_at),
    'owner', (SELECT string_agg(o.sector_id::text || '/' || o.source, ',' ORDER BY o.sector_id)
                FROM private.ws_ownership o WHERE o.relation_name = 'alert_logs' AND o.resource_id = a.id::text),
    'history', (SELECT jsonb_agg(jsonb_build_array(h.action, t.pt(h.created_at), h.note,
                       h.metadata->>'occurrence_count', h.metadata->>'condition_active', h.metadata->>'message')
                       ORDER BY t.pt(h.created_at), h.action, h.note)
                  FROM public.alert_action_history h WHERE h.alert_id = a.id))
  FROM public.alert_logs a;

  INSERT INTO t.snap
  SELECT p_phase, p_scen, p_pass, 'counter',
    concat_ws('|', c.date, coalesce(c.lot_id::text, ''), coalesce(c.load_number, ''), coalesce(c.order_number, ''),
              coalesce(c.environment_name, ''), c.cell_name, coalesce(c.machine_id::text, '')),
    jsonb_build_object(
      'lot_code', c.lot_code, 'customer_name', c.customer_name, 'machine_name', c.machine_name,
      'metric_unit', c.metric_unit, 'metric_unit_label', c.metric_unit_label,
      'load_number', c.load_number, 'order_number', c.order_number, 'environment_name', c.environment_name,
      'planned', c.planned_quantity, 'approved', c.approved_quantity, 'rejected', c.rejected_quantity,
      'blocked', c.blocked_quantity, 'pending', c.pending_quantity, 'updated_at', t.pt(c.updated_at),
      'owner', (SELECT string_agg(o.sector_id::text || '/' || o.source, ',' ORDER BY o.sector_id)
                  FROM private.ws_ownership o WHERE o.relation_name = 'production_realtime_counters' AND o.resource_id = c.id::text))
  FROM public.production_realtime_counters c;
END $$;

CREATE OR REPLACE FUNCTION t.pass(p_pass int, p_alerts jsonb, p_actives text[]) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  INSERT INTO t.pass_times VALUES (p_pass, now());
  r := private.reconcile_mes_alerts_config_core_v1(p_alerts, p_actives);
  INSERT INTO t.results VALUES (current_setting('t.phase'), current_setting('t.scen'), p_pass, r);
  IF current_setting('t.snapshots') = 'on' THEN
    PERFORM t.snapshot(current_setting('t.phase'), current_setting('t.scen'), p_pass);
  END IF;
  RETURN r;
END $$;

-- Escrita direta feita por um usuário (mesma transação do carimbo da passada).
CREATE OR REPLACE FUNCTION t.direct(p_pass int, p_sql text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO t.pass_times VALUES (p_pass, now());
  EXECUTE p_sql;
  IF current_setting('t.snapshots') = 'on' THEN
    PERFORM t.snapshot(current_setting('t.phase'), current_setting('t.scen'), p_pass);
  END IF;
END $$;

-- Tentativa que pode falhar: registra o erro em vez de abortar o roteiro.
CREATE OR REPLACE FUNCTION t.attempt(p_pass int, p_alerts jsonb, p_actives text[]) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE r jsonb;
BEGIN
  INSERT INTO t.pass_times VALUES (p_pass, now());
  BEGIN
    r := private.reconcile_mes_alerts_config_core_v1(p_alerts, p_actives);
  EXCEPTION WHEN OTHERS THEN
    r := jsonb_build_object('sqlstate', SQLSTATE, 'message', SQLERRM);
  END;
  INSERT INTO t.results VALUES (current_setting('t.phase'), current_setting('t.scen'), p_pass, r);
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION t.flush(p_pass int) RETURNS int LANGUAGE plpgsql AS $$
DECLARE r int;
BEGIN
  INSERT INTO t.pass_times VALUES (p_pass, now());
  r := private.flush_production_realtime_counter_deltas_v1(5000);
  INSERT INTO t.results VALUES (current_setting('t.phase'), current_setting('t.scen'), p_pass, to_jsonb(r));
  IF current_setting('t.snapshots') = 'on' THEN
    PERFORM t.snapshot(current_setting('t.phase'), current_setting('t.scen'), p_pass);
  END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION t.d(p jsonb) RETURNS void LANGUAGE sql AS $$
  INSERT INTO private.production_realtime_counter_deltas_v1
    (date, lot_id, lot_code, load_number, order_number, customer_name, environment_name, cell_name, machine_id,
     machine_name, metric_unit, metric_unit_label, planned_delta, approved_delta, rejected_delta, blocked_delta,
     pending_delta, sector_id)
  SELECT r.date, r.lot_id, r.lot_code, r.load_number, r.order_number, r.customer_name, r.environment_name,
         r.cell_name, r.machine_id, r.machine_name, r.metric_unit, r.metric_unit_label,
         coalesce(r.planned_delta, 0), coalesce(r.approved_delta, 0), coalesce(r.rejected_delta, 0),
         coalesce(r.blocked_delta, 0), coalesce(r.pending_delta, 0), r.sector_id
    FROM jsonb_populate_record(NULL::private.production_realtime_counter_deltas_v1, p) r $$;

-- Marca de partida do cenário: posição do WAL e contadores do gatilho de posse.
-- Chame depois de "SELECT pg_stat_force_next_flush()" para os contadores estarem em dia.
CREATE OR REPLACE FUNCTION t.mark(p_label text) RETURNS void LANGUAGE sql
AS $$ INSERT INTO t.lsn VALUES (p_label, pg_current_wal_lsn(),
        coalesce((SELECT sum(calls) FROM pg_stat_user_functions WHERE funcname = 'ws_guard_write'), 0),
        coalesce((SELECT sum(calls) FROM pg_stat_user_functions WHERE funcname = 'track_consultation_revision_v2'), 0)) $$;

-- Medidas do cenário: posses, órfãs, execuções do gatilho de posse, WAL.
CREATE OR REPLACE FUNCTION t.capture(p_scen text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ph text := current_setting('t.phase');
BEGIN
  INSERT INTO t.metrics VALUES
   (ph, p_scen, 'alert_rows', (SELECT count(*) FROM public.alert_logs)),
   (ph, p_scen, 'ownership_alert_logs', (SELECT count(*) FROM private.ws_ownership WHERE relation_name = 'alert_logs')),
   (ph, p_scen, 'orphans_alert_logs', (SELECT count(*) FROM private.ws_ownership o WHERE o.relation_name = 'alert_logs'
       AND NOT EXISTS (SELECT 1 FROM public.alert_logs a WHERE a.id::text = o.resource_id))),
   (ph, p_scen, 'counter_rows', (SELECT count(*) FROM public.production_realtime_counters)),
   (ph, p_scen, 'ownership_counters', (SELECT count(*) FROM private.ws_ownership WHERE relation_name = 'production_realtime_counters')),
   (ph, p_scen, 'orphans_counters', (SELECT count(*) FROM private.ws_ownership o WHERE o.relation_name = 'production_realtime_counters'
       AND NOT EXISTS (SELECT 1 FROM public.production_realtime_counters c WHERE c.id::text = o.resource_id))),
   (ph, p_scen, 'guard_calls', coalesce((SELECT sum(calls) FROM pg_stat_user_functions WHERE funcname = 'ws_guard_write'), 0)
        - coalesce((SELECT l.guard0 FROM t.lsn l WHERE l.label = p_scen), 0)),
   (ph, p_scen, 'ownership_stmt_trigger_calls', coalesce((SELECT sum(calls) FROM pg_stat_user_functions WHERE funcname = 'track_consultation_revision_v2'), 0)
        - coalesce((SELECT l.stmt0 FROM t.lsn l WHERE l.label = p_scen), 0)),
   (ph, p_scen, 'wal_bytes', coalesce((SELECT pg_wal_lsn_diff(pg_current_wal_lsn(), l.lsn) FROM t.lsn l WHERE l.label = p_scen), 0));
END $$;

-- ---------------------------------------------------------------- alertas
\set A1  't.al(''late_lot:L1'',''Corte'',''Lote L1 atrasado'',''warning'',''late_lot'',null)'
\set A1b 't.al(''late_lot:L1'',''Corte'',''Lote L1 atrasado ha 3 dias'',''critical'',''late_lot'',null)'
\set A2  't.al(''blocked_lot:L2'',''Furacao'',''Lote L2 bloqueado'',''critical'',''blocked_lot'',null)'
\set A3  't.al(''high_rejections:Corte'',''Corte'',''Rejeicao alta'',''warning'',''high_rejections'',null)'
\set A4  't.al(''stuck_pieces_group:Borda:7'',''Borda'',''Pecas paradas na borda'',''warning'',''stuck_pieces_group'',''Borda'')'
\set A5  't.al(''pending_rework:Furacao'',''Furacao'',''Retrabalho pendente'',''info'',''pending_rework'',null)'
\set A6  't.al(''oee:Corte'',''Corte'',''OEE abaixo da meta'',''warning'',''oee'',null)'
\set A7  't.al(''collection_error:X'',''Corte'',''Erro de coleta'',''warning'',''collection_error'',null)'
\set A7b 't.al(''collection_error:X'',''Corte'',''Erro de coleta (2a leitura)'',''critical'',''collection_error'',null)'
\set A8  't.al(''   '',''Corte'',''Sem assinatura'',''warning'',''late_lot'',null)'

-- Roteiro principal: alerta novo, redetectado (campos mudando), resolvido
-- automaticamente, reaberto, baixa manual preservada, normalizada e reaparecida,
-- assinatura de outra origem, assinatura repetida no mesmo lote, assinatura vazia.
SELECT t.reset() AS _ \gset
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1') AS _ \gset
SELECT set_config('t.scen', 'alerts_main', false) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.mark('alerts_main') AS _ \gset
SELECT t.pass(1, jsonb_build_array(:A1, :A2, :A3, :A4, :A5), ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7','pending_rework:Furacao']) AS _ \gset
SELECT t.pass(2, jsonb_build_array(:A1b, :A2, :A3, :A4, :A5), ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7','pending_rework:Furacao']) AS _ \gset
SELECT t.pass(3, jsonb_build_array(:A1b, :A2, :A4), ARRAY['late_lot:L1','blocked_lot:L2','stuck_pieces_group:Borda:7']) AS _ \gset
SELECT t.pass(4, jsonb_build_array(:A1b, :A2, :A3, :A4), ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7']) AS _ \gset
SELECT t.direct(5, $$UPDATE public.alert_logs SET resolved = true, resolved_by = 'bbbbbbbb-0000-0000-0000-000000000001',
  resolution_source = 'manual', resolution_note = 'feito pelo operador' WHERE signature = 'blocked_lot:L2'$$) AS _ \gset
SELECT t.pass(6, jsonb_build_array(:A1b, :A2, :A3, :A4), ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7']) AS _ \gset
SELECT t.pass(7, jsonb_build_array(:A1b, :A3, :A4), ARRAY['late_lot:L1','high_rejections:Corte','stuck_pieces_group:Borda:7']) AS _ \gset
SELECT t.direct(8, $$INSERT INTO public.alert_logs (signature, cell, message, source) VALUES ('oee:Corte', 'Corte', 'OEE antigo', 'oee')$$) AS _ \gset
SELECT t.pass(9, jsonb_build_array(:A1b, :A2, :A3, :A4, :A5, :A6, :A7, :A7b, :A8),
  ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7','pending_rework:Furacao','oee:Corte','collection_error:X']) AS _ \gset
SELECT t.pass(10, jsonb_build_array(:A1b, :A2, :A3, :A4, :A5, :A6, :A7b),
  ARRAY['late_lot:L1','blocked_lot:L2','high_rejections:Corte','stuck_pieces_group:Borda:7','pending_rework:Furacao','oee:Corte','collection_error:X']) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.capture('alerts_main') AS _ \gset

-- Alerta que pertence a outro setor: antes e depois a conciliação é negada do mesmo jeito
-- (o gatilho de UPDATE continua sendo a checagem para linhas existentes).
SELECT t.reset() AS _ \gset
SELECT set_config('t.scen', 'alerts_denied', false) AS _ \gset
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a2') AS _ \gset
SELECT t.direct(1, $$INSERT INTO public.alert_logs (signature, cell, message, source) VALUES ('late_lot:OUTRO', 'Montagem', 'alerta do setor 2', 'mes_diagnostic')$$) AS _ \gset
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1') AS _ \gset
SELECT t.attempt(2, jsonb_build_array(t.al('late_lot:OUTRO', 'Corte', 'tentativa do setor 1', 'critical', 'late_lot', NULL)), ARRAY['late_lot:OUTRO']) AS _ \gset
SELECT t.snapshot(:'phase', 'alerts_denied', 2) AS _ \gset
SELECT t.capture('alerts_denied') AS _ \gset

-- (a)/(b) O mesmo alerta conciliado 10 vezes: antes 10 posses, depois 1.
SELECT t.reset() AS _ \gset
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1') AS _ \gset
SELECT set_config('t.scen', 'alerts_single', false) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
CHECKPOINT;
SELECT t.mark('alerts_single') AS _ \gset
SELECT format('SELECT t.pass(%s, jsonb_build_array(%s), ARRAY[''late_lot:L1'']) AS _', g, :'A1') FROM generate_series(1, 10) g \gexec
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.capture('alerts_single') AS _ \gset

-- Rajada como a de produção: 30 chamadas de 50 alertas, os mesmos 50 em cada.
CREATE OR REPLACE FUNCTION t.burst_payload() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT jsonb_agg(t.al('late_lot:B' || lpad(i::text, 3, '0'), CASE i % 3 WHEN 0 THEN 'Corte' WHEN 1 THEN 'Coladeira' ELSE 'Furacao' END,
                        'Lote B' || i || ' atrasado', 'warning', 'late_lot', NULL) ORDER BY i)
    FROM generate_series(1, 50) i $$;
CREATE OR REPLACE FUNCTION t.burst_sigs() RETURNS text[] LANGUAGE sql STABLE AS $$
  SELECT array_agg('late_lot:B' || lpad(i::text, 3, '0') ORDER BY i) FROM generate_series(1, 50) i $$;
SELECT t.reset() AS _ \gset
SELECT t.ctx(true, 'aaaaaaaa-0000-0000-0000-0000000000a1') AS _ \gset
SELECT set_config('t.scen', 'alerts_burst', false) AS _ \gset
SELECT set_config('t.snapshots', 'off', false) AS _ \gset
SELECT t.pass(1, t.burst_payload(), t.burst_sigs()) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
CHECKPOINT;
SELECT t.mark('alerts_burst') AS _ \gset
SELECT format('SELECT t.pass(%s, t.burst_payload(), t.burst_sigs()) AS _', g) FROM generate_series(2, 30) g \gexec
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.capture('alerts_burst') AS _ \gset
SELECT t.snapshot(:'phase', 'alerts_burst', 30) AS _ \gset
SELECT set_config('t.snapshots', 'on', false) AS _ \gset

-- --------------------------------------------------------------- contadores
\set L1 '''11111111-0000-0000-0000-000000000001'''
\set L2 '''11111111-0000-0000-0000-000000000002'''
\set S1 '''aaaaaaaa-0000-0000-0000-0000000000a1'''
\set M1 '''dddddddd-0000-0000-0000-000000000001'''
\set K1 '''{"date":"2026-12-04","lot_id":"11111111-0000-0000-0000-000000000001","load_number":"C1","order_number":"P1","environment_name":"Cozinha","cell_name":"Corte","machine_id":"dddddddd-0000-0000-0000-000000000001","sector_id":"aaaaaaaa-0000-0000-0000-0000000000a1"}''::jsonb'
\set K2 '''{"date":"2026-12-04","order_number":"P2","cell_name":"Corte","sector_id":"aaaaaaaa-0000-0000-0000-0000000000a1"}''::jsonb'
\set K3 '''{"date":"2026-12-04","order_number":"P3","cell_name":"Corte"}''::jsonb'
\set K4 '''{"date":"2026-12-04","order_number":"P4","cell_name":"Furacao"}''::jsonb'
\set K5 '''{"date":"2026-12-04","lot_id":"99999999-0000-0000-0000-000000000009","order_number":"P5","cell_name":"Corte"}''::jsonb'
\set K6 '''{"date":"2026-12-04","lot_id":"11111111-0000-0000-0000-000000000002","order_number":"P6","cell_name":"Coladeira","sector_id":"aaaaaaaa-0000-0000-0000-0000000000a1"}''::jsonb'
\set K7 '''{"date":"2026-12-05","lot_id":"11111111-0000-0000-0000-000000000001","load_number":"C1","order_number":"P1","environment_name":"Cozinha","cell_name":"Corte","machine_id":"dddddddd-0000-0000-0000-000000000001","sector_id":"aaaaaaaa-0000-0000-0000-0000000000a1"}''::jsonb'

-- Roteiro principal da descarga (o cron roda sem usuário e sem setor):
-- contador novo (com e sem lote/máquina/carga), existente, soma de vários
-- deltas da mesma chave, valor ausente que mantém o antigo, corte em zero com
-- remoção da linha, delta líquido zero, só negativo, lote removido, recriação.
SELECT t.reset() AS _ \gset
SELECT t.ctx(false, NULL) AS _ \gset
SELECT set_config('t.scen', 'counters_main', false) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.mark('counters_main') AS _ \gset
SELECT t.d(:K1 || '{"planned_delta":10,"approved_delta":4,"lot_code":"L1","customer_name":"Cliente A","machine_name":"Serra","metric_unit":"pc","metric_unit_label":"pecas"}'),
       t.d(:K2 || '{"approved_delta":3,"lot_code":"S/L","machine_name":"Manual"}'),
       t.d(:K3 || '{"planned_delta":5}'), t.d(:K3 || '{"planned_delta":-5}'),
       t.d(:K4 || '{"approved_delta":-3}'),
       t.d(:K5 || '{"approved_delta":1}'),
       t.d(:K6 || '{"planned_delta":2}') AS _ \gset
SELECT t.flush(1) AS _ \gset
SELECT t.d(:K1 || '{"approved_delta":2,"rejected_delta":1,"lot_code":"L1b"}'),
       t.d(:K1 || '{"approved_delta":1,"customer_name":"Cliente B"}'),
       t.d(:K2 || '{"approved_delta":-5}'),
       t.d(:K6 || '{"pending_delta":1}') AS _ \gset
SELECT t.flush(2) AS _ \gset
SELECT t.d(:K2 || '{"approved_delta":7,"planned_delta":7}'),
       t.d(:K1 || '{"blocked_delta":2}'),
       t.d(:K7 || '{"planned_delta":4}') AS _ \gset
SELECT t.flush(3) AS _ \gset
SELECT t.d(:K1 || '{"approved_delta":1}'), t.d(:K6 || '{"planned_delta":-9}'), t.d(:K7 || '{"approved_delta":1}') AS _ \gset
SELECT t.flush(4) AS _ \gset
SELECT t.d(:K1 || '{"approved_delta":1}') AS _ \gset
SELECT t.flush(5) AS _ \gset
SELECT t.flush(6) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.capture('counters_main') AS _ \gset

-- Descarga em volume: 20 chaves já existentes, 15 passadas.
CREATE OR REPLACE FUNCTION t.cburst_deltas() RETURNS void LANGUAGE sql AS $$
  SELECT t.d(jsonb_build_object('date', '2026-12-04', 'order_number', 'PB' || lpad(i::text, 2, '0'), 'cell_name',
         CASE i % 3 WHEN 0 THEN 'Corte' WHEN 1 THEN 'Coladeira' ELSE 'Furacao' END, 'approved_delta', 1, 'planned_delta', 2,
         'sector_id', 'aaaaaaaa-0000-0000-0000-0000000000a1', 'lot_code', 'LB' || i, 'machine_name', 'M' || i))
    FROM generate_series(1, 20) i $$;
SELECT t.reset() AS _ \gset
SELECT t.ctx(false, NULL) AS _ \gset
SELECT set_config('t.scen', 'counters_burst', false) AS _ \gset
SELECT set_config('t.snapshots', 'off', false) AS _ \gset
SELECT t.cburst_deltas() AS _ \gset
SELECT t.flush(1) AS _ \gset
SELECT pg_stat_force_next_flush() AS _ \gset
CHECKPOINT;
SELECT t.mark('counters_burst') AS _ \gset
SELECT s FROM (
  SELECT g, 1 AS k, 'SELECT t.cburst_deltas() AS _' AS s FROM generate_series(2, 15) g
  UNION ALL
  SELECT g, 2, format('SELECT t.flush(%s) AS _', g) FROM generate_series(2, 15) g
) x ORDER BY g, k \gexec
SELECT pg_stat_force_next_flush() AS _ \gset
SELECT t.capture('counters_burst') AS _ \gset
SELECT t.snapshot(:'phase', 'counters_burst', 15) AS _ \gset
SELECT set_config('t.snapshots', 'on', false) AS _ \gset
