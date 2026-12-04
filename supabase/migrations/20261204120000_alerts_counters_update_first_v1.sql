-- Conciliador de alertas e descarga de contadores: atualizam primeiro e só
-- inserem o que falta, para parar de criar posses órfãs em private.ws_ownership.
--
-- Medição (04/12/2026, produção, somente leitura):
-- * private.ws_ownership tem ~1,59 milhão de linhas (584 MB com índices).
--   Das 698.312 posses de alert_logs, 678.638 (97%) apontam para linhas que não
--   existem; em production_realtime_counters são 7.337 de 7.581 (97%).
-- * Causa: private.reconcile_mes_alerts_config_core_v1 e
--   private.flush_production_realtime_counter_deltas_v1 gravam com
--   INSERT ... ON CONFLICT DO UPDATE. O gatilho BEFORE INSERT
--   private.ws_guard_write grava a posse do id sorteado para a linha "nova"
--   antes de o conflito ser descoberto; o conflito vira UPDATE, a linha nova
--   nunca existe e a posse fica órfã. No UPDATE o mesmo gatilho roda de novo,
--   então cada alerta já existente custa 2 execuções do gatilho por passada.
-- * Alertas (conciliador, chamado pelo cliente em lotes de 50 por
--   reconcile_mes_alert_config_batch_v1): 238 chamadas em 4,6 dias (média de
--   2,1 por hora), em rajadas de ~30 chamadas (~1.500 alertas), 1 a 3 rajadas
--   por dia; 908 ms e 534 KB de WAL por chamada. Em 03/12 (UTC) foram criadas
--   3.314 posses de alert_logs, 2.595 (78%) órfãs; em 04/12 até as 14 h, 1.463
--   e 1.210. É a única função do banco que faz INSERT em alert_logs.
-- * Contadores (descarga, cron a cada 30 s = 120 por hora, ~7 ms): hoje quase
--   não encontra deltas (~1 posse nova por dia, nenhuma órfã desde 22/11). As
--   7.337 órfãs vêm de rajadas de coleta (08/11: 411, 09/11: 1.936, 10/11: 705,
--   22/11: 1.798 posses por dia). A mudança protege dessas rajadas; não muda o
--   dia a dia atual.
--
-- O que muda (somente estas duas funções; ws_guard_write, assinaturas,
-- SECURITY DEFINER, search_path e permissões ficam como estão):
-- * conciliador: UPDATE public.alert_logs ... WHERE signature = ...; só se não
--   achou a linha, o mesmo INSERT ... ON CONFLICT (signature) DO UPDATE de antes.
-- * descarga: UPDATE public.production_realtime_counters ... com as 7
--   expressões de uq_production_realtime_counters; só se não achou a linha, o
--   mesmo INSERT ... ON CONFLICT ... DO UPDATE de antes.
-- * Partiu da definição VIVA (não da cópia do repositório, que tem comentários a
--   mais na descarga). "diff -w" contra a definição viva só tem linhas
--   acrescentadas: o resto do corpo é idêntico.
--
-- Equivalência:
-- * Os campos do UPDATE são exatamente os do DO UPDATE. EXCLUDED.x é o valor
--   proposto depois dos gatilhos BEFORE INSERT, e nenhum deles altera esses
--   campos: public.handle_alert_logs_before só preenche colunas que o DO UPDATE
--   não toca e private.ws_guard_write devolve NEW intacto (contadores: só este).
-- * Linha existente: BEFORE UPDATE e AFTER UPDATE disparam como antes, inclusive
--   ws_guard_write com a posse real da linha e ws_matches(OLD) (quem não pode
--   escrever continua recebendo WORKSPACE_WRITE_DENIED). Deixa de disparar só o
--   BEFORE INSERT, cujos efeitos eram a posse órfã e uma segunda checagem de
--   escopo sobre os mesmos campos.
-- * Linha nova: o mesmo INSERT de antes, com posse gravada no BEFORE INSERT.
-- * Corrida: se outra sessão inserir a mesma chave entre o UPDATE e o INSERT,
--   o ON CONFLICT espera e atualiza, como antes (provado em tests/).
-- * Planos: os dois UPDATE usam alert_logs_signature_key e
--   uq_production_realtime_counters (plano genérico incluído).
-- * Premissas (md5 de ws_guard_write e handle_alert_logs_before, índices
--   únicos) são conferidas pela guarda; se mudarem, a migração aborta.
--
-- Não feito de propósito: pular o UPDATE quando só updated_at mudaria. O
-- gatilho BEFORE UPDATE avança last_detected_at a cada passada de alerta aberto,
-- get_mes_dashboard_alerts_v1 devolve esse campo, o catálogo do Copilot o lista
-- e o realtime de alert_logs invalida telas a cada UPDATE; pular a gravação
-- congelaria a "última detecção". Fica para uma decisão de produto.
--
-- Esta migração só impede novas órfãs; as ~858 mil existentes serão removidas pela
-- limpeza 20261203160000_ws_ownership_orphans_v1 (PR #458), instalada em 04/12.
--
-- Aplicar em transação única (apply_migration, editor SQL inteiro ou
-- psql --single-transaction): fora dela o set local não vale e uma falha na
-- verificação final deixaria a primeira função já trocada.
--
-- Efeito esperado (local, mesmo roteiro antes/depois; tests/alerts-update-first):
-- * alerta já existente: 2 execuções de ws_guard_write -> 1; posses 1 por
--   conciliação -> 1 no total; INSERTs em ws_ownership (e seus 3 gatilhos de
--   instrução) pela metade; WAL da rajada de alertas -74%.
-- * produção (extrapolação do dia 03/12): ~2,6 mil posses órfãs, ~2,6 mil
--   execuções de ws_guard_write e ~2,6 mil INSERTs em ws_ownership a menos por
--   dia, e ~1 MB/dia a menos de crescimento da tabela (~385 bytes por linha com
--   índices).
--
-- Reversão: supabase/rollbacks/20261204120000_alerts_counters_update_first_v1.sql

set local lock_timeout = '3s';

-- Pre-condicao: as funcoes vivas tem de ser exatamente as que este arquivo
-- substitui (md5 de prosrc e de pg_get_functiondef). Se forem outras, nada e
-- alterado e a mensagem diz qual definicao mudou. As duas funcoes de gatilho
-- abaixo sustentam a equivalencia descrita no cabecalho; se mudaram, a analise
-- precisa ser refeita antes de aplicar.
do $guard$
declare
  r record;
  v_src text;
  v_def text;
begin
  for r in
    select * from (values
      ('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])', '6bc73ea3fb3f185d48967813c31015af', '60e17778decae83719650af317bcc4fe', '27e32ea0baa06c07d927c3bf7a8664b5', '1a16de49da33d7bb561c71858595b6d1'),
      ('private.flush_production_realtime_counter_deltas_v1(integer)', '2f0d1eb56649643b82d22aac7887f0dc', 'd79ae5393fdb2c7741b79882c4059a76', 'e69ccb65f1e71a0b16691a0dc8a7b74e', '194df54133446b5f98a9c0092c0d2c83')
    ) as t(sig, old_src, old_def, new_src, new_def)
  loop
    if to_regprocedure(r.sig) is null then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_FUNCTION_MISSING: %', r.sig;
    end if;
    select md5(p.prosrc), md5(pg_get_functiondef(p.oid)) into v_src, v_def
      from pg_proc p where p.oid = to_regprocedure(r.sig);
    if v_src = r.new_src and v_def = r.new_def then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_ALREADY_APPLIED: % ja tem a definicao desta migracao', r.sig;
    end if;
    if v_src is distinct from r.old_src or v_def is distinct from r.old_def then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_BASELINE_CHANGED: % prosrc=% (esperado %), definicao=% (esperada %)',
        r.sig, v_src, r.old_src, v_def, r.old_def;
    end if;
  end loop;

  for r in
    select * from (values
      ('private.ws_guard_write()', '0d0b05ab87f3c9d3109ab72733b616be'),
      ('public.handle_alert_logs_before()', '313c7df9a4e253200f6f88d3ab00c1a1')
    ) as t(sig, expected_src)
  loop
    select md5(p.prosrc) into v_src from pg_proc p where p.oid = to_regprocedure(r.sig);
    if v_src is distinct from r.expected_src then
      raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_PREMISE_CHANGED: % prosrc=% (esperado %); refaca a analise de equivalencia',
        r.sig, v_src, r.expected_src;
    end if;
  end loop;

  -- Os dois ON CONFLICT dependem destes indices unicos.
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'alert_logs'
                   and indexname = 'alert_logs_signature_key'
                   and indexdef = 'CREATE UNIQUE INDEX alert_logs_signature_key ON public.alert_logs USING btree (signature)') then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_PREMISE_CHANGED: alert_logs_signature_key';
  end if;
  if not exists (select 1 from pg_indexes where schemaname = 'public' and tablename = 'production_realtime_counters'
                   and indexname = 'uq_production_realtime_counters') then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_PREMISE_CHANGED: uq_production_realtime_counters';
  end if;
end
$guard$;

CREATE OR REPLACE FUNCTION private.reconcile_mes_alerts_config_core_v1(p_alerts jsonb, p_active_signatures text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions'
AS $function$
DECLARE
  v_alert jsonb;
  v_signature text;
  v_cell text;
  v_stage text;
  v_cell_count integer;
  v_catalog_cell text;
  v_now timestamptz := now();
  v_user_id uuid := auth.uid();
  v_detected_count integer := 0;
  v_resolved_count integer := 0;
  v_normalized_count integer := 0;
  v_active_signatures text[] := COALESCE(p_active_signatures, ARRAY[]::text[]);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuario nao autenticado.' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM sector_workspace.profiles
     WHERE id = v_user_id
       AND COALESCE(active, true) = true
  ) THEN
    RAISE EXCEPTION 'Usuario inativo ou nao autorizado para sincronizar alertas.'
      USING ERRCODE = '42501';
  END IF;

  -- The selected workspace and existing page/cell permissions remain mandatory.
  PERFORM private.assert_sector_global_read();
  IF private.ws_requested_sector() IS NULL
     OR NOT (public.has_permission('view_mes_alerts') OR public.has_permission('resolve_mes_alerts')) THEN
    RAISE EXCEPTION 'WORKSPACE_ALERT_DIAGNOSTIC_DENIED' USING ERRCODE = '42501';
  END IF;

  -- Evita que diagnosticos simultaneos de abas/usuarios conciliem estados cruzados.
  PERFORM pg_advisory_xact_lock(hashtext('public.reconcile_mes_alerts/' || private.ws_requested_sector()::text));

  FOR v_alert IN
    SELECT value
      FROM jsonb_array_elements(COALESCE(p_alerts, '[]'::jsonb))
  LOOP
    v_signature := NULLIF(btrim(v_alert->>'signature'), '');
    IF v_signature IS NULL THEN
      CONTINUE;
    END IF;

    -- Old open tabs may still send Borda/Usinagem or special-door names.
    -- Normalize only within the validated sector, with a unique catalog match.
    v_cell := v_alert->>'cell';
    IF COALESCE(v_alert->'metadata'->>'type',split_part(v_signature,':',1))
       IN ('stuck_pieces_group','pending_rework','pending_replacement','special_piece','pending_special_piece') THEN
      v_stage := CASE WHEN public.normalize_production_name(COALESCE(NULLIF(v_alert->'metadata'->>'stage',''),v_cell))
        IN ('maranello','sorrento','gallardos','puxadorescavagallardos','puxadorcavagallardos') THEN 'joinery'
        ELSE public.canonical_production_stage_name(COALESCE(NULLIF(v_alert->'metadata'->>'stage',''),v_cell)) END;
      IF NOT EXISTS(SELECT 1 FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
        WHERE sc.sector_id=private.ws_requested_sector() AND lower(btrim(c.name))=lower(btrim(v_cell))) THEN
        SELECT count(*),min(c.name) INTO v_cell_count,v_catalog_cell
          FROM public.sector_cells sc JOIN public.cells c ON c.id=sc.cell_id
          WHERE sc.sector_id=private.ws_requested_sector() AND c.active IS TRUE
            AND public.canonical_production_stage_name(c.name)=v_stage;
        IF v_cell_count=1 THEN v_cell:=v_catalog_cell; END IF;
      END IF;
    END IF;

    -- Atualiza primeiro: alerta ja existente e o caso comum, e a tentativa de
    -- INSERT gravava a posse de um id sorteado (ws_guard_write, BEFORE INSERT)
    -- que nunca chegava a existir. O ON CONFLICT segue como rede contra corrida.
    UPDATE public.alert_logs
       SET cell = v_cell,
           message = v_alert->>'message',
           severity = COALESCE(v_alert->>'severity', 'warning'),
           metadata = COALESCE(v_alert->'metadata', '{}'::jsonb),
           condition_active = true,
           resolved = false,
           updated_at = v_now
     WHERE signature = v_signature;

    IF NOT FOUND THEN
      INSERT INTO public.alert_logs (
        signature,
        cell,
        message,
        severity,
        metadata,
        source,
        resolved,
        condition_active,
        triggered_at,
        date
      ) VALUES (
        v_signature,
        v_cell,
        v_alert->>'message',
        COALESCE(v_alert->>'severity', 'warning'),
        COALESCE(v_alert->'metadata', '{}'::jsonb),
        'mes_diagnostic',
        false,
        true,
        v_now,
        v_now::date
      )
      ON CONFLICT (signature) DO UPDATE
        SET cell = EXCLUDED.cell,
            message = EXCLUDED.message,
            severity = EXCLUDED.severity,
            metadata = EXCLUDED.metadata,
            condition_active = true,
            resolved = false,
            updated_at = v_now;
    END IF;

    v_detected_count := v_detected_count + 1;
  END LOOP;

  -- Ocorrencias abertas que sumiram do diagnostico sao normalizadas automaticamente.
  UPDATE public.alert_logs
     SET resolved = true,
         resolved_at = v_now,
         resolution_source = 'automatic',
         resolution_note = 'Normalizado automaticamente no diagnostico.',
         condition_active = false,
         updated_at = v_now
   WHERE source = 'mes_diagnostic'
     AND private.ws_matches('alert_logs', to_jsonb(alert_logs))
     AND (public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(cell))
     AND split_part(signature, ':', 1) IN (
       'stuck_pieces_group','pending_special_piece','late_lot','blocked_lot',
       'pending_rework','collection_error','stuck_collection',
       'high_rejections','high_duplicates','pending_replacement')
     AND COALESCE(resolved, false) = false
     AND NOT (signature = ANY(v_active_signatures));

  GET DIAGNOSTICS v_resolved_count = ROW_COUNT;

  -- Uma baixa manual continua resolvida, mas registramos quando sua condicao
  -- fisica desapareceu. Se a assinatura voltar depois, sera uma nova ocorrencia.
  UPDATE public.alert_logs
     SET condition_active = false,
         updated_at = v_now
   WHERE source = 'mes_diagnostic'
     AND private.ws_matches('alert_logs', to_jsonb(alert_logs))
     AND (public.current_profile_has_global_cell_access() OR public.profile_can_access_cell(cell))
     AND split_part(signature, ':', 1) IN (
       'stuck_pieces_group','pending_special_piece','late_lot','blocked_lot',
       'pending_rework','collection_error','stuck_collection',
       'high_rejections','high_duplicates','pending_replacement')
     AND resolved = true
     AND condition_active = true
     AND NOT (signature = ANY(v_active_signatures));

  GET DIAGNOSTICS v_normalized_count = ROW_COUNT;

  RETURN jsonb_build_object(
    'success', true,
    'detected_count', v_detected_count,
    'resolved_count', v_resolved_count,
    'normalized_count', v_normalized_count
  );
END;
$function$;
REVOKE ALL ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.reconcile_mes_alerts_config_core_v1(jsonb,text[]) TO authenticated;

CREATE OR REPLACE FUNCTION private.flush_production_realtime_counter_deltas_v1(p_limit integer DEFAULT 5000)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_zero uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  g record;
  v_id uuid;
  v_applied integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(hashtextextended('flush_production_realtime_counter_deltas_v1', 0)) THEN
    RETURN 0;
  END IF;
  PERFORM set_config('lock_timeout', '3s', true);

  FOR g IN
    WITH taken AS (
      DELETE FROM private.production_realtime_counter_deltas_v1 d
      WHERE d.id IN (SELECT x.id FROM private.production_realtime_counter_deltas_v1 x ORDER BY x.id LIMIT greatest(1, p_limit))
      RETURNING d.*
    )
    SELECT t.date, t.lot_id, t.cell_name, t.machine_id,
      coalesce(t.load_number, '') k_load, coalesce(t.order_number, '') k_order, coalesce(t.environment_name, '') k_env,
      max(t.load_number) load_number, max(t.order_number) order_number, max(t.environment_name) environment_name,
      (array_agg(t.lot_code ORDER BY t.id DESC) FILTER (WHERE t.lot_code IS NOT NULL))[1] lot_code,
      (array_agg(t.customer_name ORDER BY t.id DESC) FILTER (WHERE t.customer_name IS NOT NULL))[1] customer_name,
      (array_agg(t.machine_name ORDER BY t.id DESC) FILTER (WHERE t.machine_name IS NOT NULL))[1] machine_name,
      (array_agg(t.metric_unit ORDER BY t.id DESC) FILTER (WHERE t.metric_unit IS NOT NULL))[1] metric_unit,
      (array_agg(t.metric_unit_label ORDER BY t.id DESC) FILTER (WHERE t.metric_unit_label IS NOT NULL))[1] metric_unit_label,
      (array_agg(t.sector_id ORDER BY t.id DESC) FILTER (WHERE t.sector_id IS NOT NULL))[1] sector_id,
      sum(t.planned_delta) planned_delta, sum(t.approved_delta) approved_delta, sum(t.rejected_delta) rejected_delta,
      sum(t.blocked_delta) blocked_delta, sum(t.pending_delta) pending_delta
    FROM taken t
    GROUP BY t.date, t.lot_id, coalesce(t.load_number, ''), coalesce(t.order_number, ''), coalesce(t.environment_name, ''), t.cell_name, t.machine_id
    ORDER BY t.date, coalesce(t.lot_id, v_zero), coalesce(t.load_number, ''), coalesce(t.order_number, ''),
      coalesce(t.environment_name, ''), t.cell_name, coalesce(t.machine_id, v_zero)
  LOOP
    IF g.lot_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.production_lots l WHERE l.id = g.lot_id) THEN
      CONTINUE;
    END IF;
    IF g.planned_delta = 0 AND g.approved_delta = 0 AND g.rejected_delta = 0 AND g.blocked_delta = 0 AND g.pending_delta = 0 THEN
      CONTINUE;
    END IF;

    -- Atualiza primeiro: contador ja existente e o caso comum, e a tentativa de
    -- INSERT gravava a posse de um id sorteado (ws_guard_write, BEFORE INSERT)
    -- que nunca chegava a existir. O ON CONFLICT segue como rede contra corrida.
    -- A chave abaixo repete as expressoes de uq_production_realtime_counters.
    UPDATE public.production_realtime_counters AS c
       SET lot_code = COALESCE(g.lot_code, c.lot_code),
           customer_name = COALESCE(g.customer_name, c.customer_name),
           machine_name = COALESCE(g.machine_name, c.machine_name),
           metric_unit = COALESCE(g.metric_unit, c.metric_unit),
           metric_unit_label = COALESCE(g.metric_unit_label, c.metric_unit_label),
           planned_quantity = GREATEST(c.planned_quantity + g.planned_delta, 0),
           approved_quantity = GREATEST(c.approved_quantity + g.approved_delta, 0),
           rejected_quantity = GREATEST(c.rejected_quantity + g.rejected_delta, 0),
           blocked_quantity = GREATEST(c.blocked_quantity + g.blocked_delta, 0),
           pending_quantity = GREATEST(c.pending_quantity + g.pending_delta, 0),
           updated_at = now()
     WHERE c.date = g.date
       AND COALESCE(c.lot_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(g.lot_id, v_zero)
       AND COALESCE(c.load_number, '') = COALESCE(g.load_number, '')
       AND COALESCE(c.order_number, '') = COALESCE(g.order_number, '')
       AND COALESCE(c.environment_name, '') = COALESCE(g.environment_name, '')
       AND c.cell_name = g.cell_name
       AND COALESCE(c.machine_id, '00000000-0000-0000-0000-000000000000'::uuid) = COALESCE(g.machine_id, v_zero)
    RETURNING c.id INTO v_id;

    IF NOT FOUND THEN
      INSERT INTO public.production_realtime_counters AS c (
        date, lot_id, lot_code, load_number, order_number, customer_name, environment_name,
        cell_name, machine_id, machine_name, metric_unit, metric_unit_label,
        planned_quantity, approved_quantity, rejected_quantity, blocked_quantity, pending_quantity,
        updated_at
      ) VALUES (
        g.date, g.lot_id, g.lot_code, g.load_number, g.order_number, g.customer_name, g.environment_name,
        g.cell_name, g.machine_id, g.machine_name, g.metric_unit, g.metric_unit_label,
        g.planned_delta, g.approved_delta, g.rejected_delta, g.blocked_delta, g.pending_delta,
        now()
      )
      ON CONFLICT (
        date,
        (COALESCE(lot_id, '00000000-0000-0000-0000-000000000000'::uuid)),
        (COALESCE(load_number, '')),
        (COALESCE(order_number, '')),
        (COALESCE(environment_name, '')),
        cell_name,
        (COALESCE(machine_id, '00000000-0000-0000-0000-000000000000'::uuid))
      )
      DO UPDATE SET
        lot_code = COALESCE(EXCLUDED.lot_code, c.lot_code),
        customer_name = COALESCE(EXCLUDED.customer_name, c.customer_name),
        machine_name = COALESCE(EXCLUDED.machine_name, c.machine_name),
        metric_unit = COALESCE(EXCLUDED.metric_unit, c.metric_unit),
        metric_unit_label = COALESCE(EXCLUDED.metric_unit_label, c.metric_unit_label),
        planned_quantity = GREATEST(c.planned_quantity + EXCLUDED.planned_quantity, 0),
        approved_quantity = GREATEST(c.approved_quantity + EXCLUDED.approved_quantity, 0),
        rejected_quantity = GREATEST(c.rejected_quantity + EXCLUDED.rejected_quantity, 0),
        blocked_quantity = GREATEST(c.blocked_quantity + EXCLUDED.blocked_quantity, 0),
        pending_quantity = GREATEST(c.pending_quantity + EXCLUDED.pending_quantity, 0),
        updated_at = now()
      RETURNING c.id INTO v_id;
    END IF;

    IF g.sector_id IS NOT NULL THEN
      INSERT INTO private.ws_ownership(relation_name, resource_id, sector_id, source)
      VALUES ('production_realtime_counters', v_id::text, g.sector_id, 'linked')
      ON CONFLICT DO NOTHING;
    END IF;

    DELETE FROM public.production_realtime_counters
    WHERE id = v_id
      AND COALESCE(planned_quantity, 0) <= 0
      AND COALESCE(approved_quantity, 0) <= 0
      AND COALESCE(rejected_quantity, 0) <= 0
      AND COALESCE(blocked_quantity, 0) <= 0
      AND COALESCE(pending_quantity, 0) <= 0;
    v_applied := v_applied + 1;
  END LOOP;
  RETURN v_applied;
END;
$function$;
REVOKE ALL ON FUNCTION private.flush_production_realtime_counter_deltas_v1(integer) FROM PUBLIC;

-- Pos-condicao: o que ficou instalado e exatamente o que foi revisado, e a
-- funcao de gatilho de posse continua intocada.
do $verify$
begin
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])')) is distinct from '27e32ea0baa06c07d927c3bf7a8664b5'
     or (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure('private.reconcile_mes_alerts_config_core_v1(jsonb,text[])')) is distinct from '1a16de49da33d7bb561c71858595b6d1' then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_VERIFY_FAILED: private.reconcile_mes_alerts_config_core_v1(jsonb,text[])';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('private.flush_production_realtime_counter_deltas_v1(integer)')) is distinct from 'e69ccb65f1e71a0b16691a0dc8a7b74e'
     or (select md5(pg_get_functiondef(p.oid)) from pg_proc p where p.oid = to_regprocedure('private.flush_production_realtime_counter_deltas_v1(integer)')) is distinct from '194df54133446b5f98a9c0092c0d2c83' then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_VERIFY_FAILED: private.flush_production_realtime_counter_deltas_v1(integer)';
  end if;
  if (select md5(p.prosrc) from pg_proc p where p.oid = to_regprocedure('private.ws_guard_write()')) is distinct from '0d0b05ab87f3c9d3109ab72733b616be' then
    raise exception 'ALERTS_COUNTERS_UPDATE_FIRST_VERIFY_FAILED: private.ws_guard_write() mudou';
  end if;
end
$verify$;
