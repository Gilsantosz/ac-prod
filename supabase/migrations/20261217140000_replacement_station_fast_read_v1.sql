-- Posto de Reposição: registrar a peça lida levava de 3,4 a 3,5 s na produção (16/12/2026, banco livre), fora o
-- trabalho feito no fechamento da gravação, que só aparece para quem espera na tela.
-- Onde o tempo ia, medido na produção:
--   achar a ordem pelo código ......... 840 a 2.080 ms  (96 mil peças comparadas com cada ordem, sem índice)
--   código que não existe ............. mais 960 ms     (a mesma comparação, pela peça original)
--   progresso do lote geral inteiro ... ~450 ms         (recalculado 2 vezes por leitura, uma por peça alterada)
--   de novo, no fechamento ............ mais 3 contas   (o gatilho adiado da leitura altera as duas peças outra vez
--                                                        e confere o lote geral; na cópia local, 910 ms)
--   reconferir o lote ................. ~450 ms         (junção ampla e rota normalizada peça por peça)
-- O que muda:
--   1. A ordem é achada pelos índices que já existem. As mesmas comparações, a mesma regra de setor.
--   2. O progresso do lote geral vai para a fila que a coleta comum já usa (tarefa
--      refresh-stale-collection-snapshots-v1): a porcentagem do lote geral aparece em até 30 s, como nas outras
--      coletas. Peça, ordem, lote do cliente, fila do posto e avisos continuam na hora, na mesma gravação.
--      A conferência que fecha lotes completos continua na hora quando a peça termina a rota; nas etapas do meio,
--      em que a peça ainda impede o lote de fechar, ela vai junto com o progresso.
--   3. A reconferência do lote faz as mesmas contas com consultas pontuais.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

CREATE INDEX IF NOT EXISTS replacement_orders_station_barcode_v1 ON public.replacement_orders(replacement_barcode) WHERE replacement_piece_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS replacement_orders_station_code_v1 ON public.replacement_orders(replacement_code) WHERE replacement_piece_id IS NOT NULL;

-- Só recebe linhas novas, então quem grava nunca espera a tarefa que está recalculando outro lote.
-- A tarefa só enxerga o pedido depois que a leitura foi gravada: nenhum recálculo usa dado velho.
CREATE TABLE IF NOT EXISTS private.collection_batch_refresh_requests_v1(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 batch_id uuid NOT NULL,
 requested_at timestamptz NOT NULL DEFAULT clock_timestamp());
ALTER TABLE private.collection_batch_refresh_requests_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_batch_refresh_requests_v1 FROM PUBLIC,anon,authenticated,service_role;
DROP TRIGGER IF EXISTS job_cadence_wake_v1 ON private.collection_batch_refresh_requests_v1;
CREATE TRIGGER job_cadence_wake_v1 AFTER INSERT ON private.collection_batch_refresh_requests_v1
 FOR EACH STATEMENT EXECUTE FUNCTION private.job_cadence_wake_trigger_v1('refresh-stale-collection-snapshots-v1');

DO $station$
DECLARE
 r record; target regprocedure; source text; changed text; meta jsonb; saved jsonb:='{}'; pairs text[];
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'STATION_READ_AUTHORITY_DRIFT'; END IF;
 -- Cada trecho aparece uma única vez no texto revisado; qualquer outra versão cancela tudo.
 FOR r IN SELECT * FROM (VALUES
  ('public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb)','1e06e30a5177ce14cc9e4419c44835a2','d2ee572b57d8e8414cb3de3e163f1355',ARRAY[
   [$f$  v_offline_reconciliation boolean := coalesce((p_payload ->> 'queued_offline')::boolean, false);
$f$,$t$  v_offline_reconciliation boolean := coalesce((p_payload ->> 'queued_offline')::boolean, false);
  v_code_pieces uuid[];
$t$],
   [$f$  select replacement.* into v_order
  from sector_workspace.replacement_orders replacement
  join sector_workspace.production_pieces piece on piece.id = replacement.replacement_piece_id
  where replacement.replacement_piece_id is not null
    and (
      replacement.replacement_barcode = v_code
      or replacement.replacement_code = v_code
      or piece.piece_uid = v_code
      or piece.traceability_code = v_code
      or piece.piece_code = v_code
      or piece.id::text = v_code
    )
$f$,$t$  -- Um índice por forma de código. Aqui só saem identificadores; quem decide se a ordem e a peça
  -- pertencem ao setor são as visões sector_workspace logo abaixo. O OFFSET 0 mantém essa conferência
  -- pontual; sem ele o banco monta a lista de todas as peças do setor para conferir uma.
  v_code_pieces := array(
    select piece.id from public.production_pieces piece where piece.piece_uid = v_code
    union
    select piece.id from public.production_pieces piece where piece.traceability_code = v_code
    union
    select piece.id from public.production_pieces piece where piece.piece_code = v_code
    union
    select piece.id from public.production_pieces piece
    where piece.id = case when v_code ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then v_code::uuid end
  );

  select replacement.* into v_order
  from sector_workspace.replacement_orders replacement
  where replacement.id = any(array(
      select candidate.id from public.replacement_orders candidate
      where candidate.replacement_piece_id is not null and candidate.replacement_barcode = v_code
      union
      select candidate.id from public.replacement_orders candidate
      where candidate.replacement_piece_id is not null and candidate.replacement_code = v_code
      union
      select candidate.id from public.replacement_orders candidate
      where candidate.replacement_piece_id is not null and candidate.replacement_piece_id = any(v_code_pieces)
    ))
    and exists (select 1 from sector_workspace.production_pieces piece where piece.id = replacement.replacement_piece_id offset 0)
$t$],
   [$f$      join sector_workspace.production_pieces original_piece on original_piece.id = replacement.original_piece_id
      where original_piece.piece_uid = v_code
         or original_piece.traceability_code = v_code
         or original_piece.piece_code = v_code
         or original_piece.id::text = v_code
$f$,$t$      where replacement.original_piece_id = any(v_code_pieces)
        and exists (select 1 from sector_workspace.production_pieces original_piece where original_piece.id = replacement.original_piece_id offset 0)
$t$],
   [$f$  update public.production_pieces
  set completed_steps = array_append(v_completed, v_expected_code),
$f$,$t$  -- Vale até o fim desta gravação: o lote geral inteiro vai para a fila; ver sync_pcp_batch_progress_from_piece.
  perform set_config('acprod.replacement_station_read', 'on', true);

  update public.production_pieces
  set completed_steps = array_append(v_completed, v_expected_code),
$t$]]),
  ('public.recalculate_replacement_lot_v2(uuid)','a253fff0e07cf2f7629595d3b8e45ab4','b5d9827bde183ded5e4f50a8113f7664',ARRAY[
   [$f$  JOIN sector_workspace.production_pieces replacement_piece
    ON replacement_piece.id = replacement.replacement_piece_id
  WHERE replacement.lot_id = p_lot_id
    AND replacement.status = 'completed'
    AND replacement_piece.status IN ('completed', 'packed', 'ready_for_shipping', 'shipped');
$f$,$t$  WHERE replacement.lot_id = p_lot_id
    AND replacement.status = 'completed'
    AND EXISTS (
      SELECT 1 FROM sector_workspace.production_pieces replacement_piece
      WHERE replacement_piece.id = replacement.replacement_piece_id
        AND replacement_piece.status IN ('completed', 'packed', 'ready_for_shipping', 'shipped')
      OFFSET 0
    );
$t$],
   [$f$  SELECT count(*) INTO v_incomplete_routes
  FROM sector_workspace.production_pieces piece
  WHERE piece.lot_id = p_lot_id
    AND piece.status IN ('completed', 'packed', 'ready_for_shipping', 'shipped')
    AND EXISTS (
$f$,$t$  -- Um lote tem centenas de peças e poucas rotas: cada combinação é conferida uma vez.
  SELECT coalesce(sum(piece.pieces), 0)::integer INTO v_incomplete_routes
  FROM (
    SELECT scoped.route_steps, scoped.completed_steps, count(*) AS pieces
    FROM sector_workspace.production_pieces scoped
    WHERE scoped.lot_id = p_lot_id
      AND scoped.status IN ('completed', 'packed', 'ready_for_shipping', 'shipped')
    GROUP BY scoped.route_steps, scoped.completed_steps
  ) piece
  WHERE EXISTS (
$t$]]),
  ('public.sync_pcp_batch_progress_from_piece()','91fa357f7ae66fa509b2da4e4525cb4f','21dae84d793de420cce3aab5fb9c207d',ARRAY[
   [$f$  -- Only the authorized deletion transaction can defer its own batch refresh.
$f$,$t$  -- Leitura do Posto de Reposição: o lote geral é recalculado uma vez, pela tarefa da coleta, depois desta gravação.
  IF current_setting('acprod.replacement_station_read', true) = 'on'
     AND OLD.pcp_import_batch_id IS NOT DISTINCT FROM NEW.pcp_import_batch_id THEN
    IF NEW.pcp_import_batch_id IS NOT NULL THEN
      INSERT INTO private.collection_batch_refresh_requests_v1(batch_id) VALUES (NEW.pcp_import_batch_id);
    END IF;
    RETURN NEW;
  END IF;
  -- Only the authorized deletion transaction can defer its own batch refresh.
$t$]]),
  ('private.drain_collection_batch_refresh_pending_v1(integer)','039c9a4888f1d06d4a4a275cf4308660','ef7ecd081cd44da123f13d2e7769cec5',ARRAY[
   [$f$  for v_target in
    select pending.batch_id
$f$,$t$  insert into private.collection_batch_refresh_pending_v1 (batch_id)
  select distinct request.batch_id from private.collection_batch_refresh_requests_v1 request on conflict (batch_id) do nothing;
  for v_target in
    select pending.batch_id
$t$],
   [$f$      delete from private.collection_batch_refresh_pending_v1 where batch_id = v_target;
$f$,$t$      delete from private.collection_batch_refresh_pending_v1 where batch_id = v_target;
      delete from private.collection_batch_refresh_requests_v1 where batch_id = v_target;
      v_station := found;
$t$],
   [$f$        perform public.refresh_pcp_batch_progress(v_target);
$f$,$t$        perform public.refresh_pcp_batch_progress(v_target);
        -- Leitura do Posto de Reposição: a conferência que fecha os lotes completos, na mesma ordem de antes.
        if v_station then perform public.reconcile_general_lot_completion(v_target); end if;
$t$],
   [$f$  v_refreshed integer := 0;
$f$,$t$  v_refreshed integer := 0;
  v_station boolean;
$t$]]),
  ('public.reconcile_replacement_piece_trail(uuid)','5807053c83daaff2bd67b91f9bb566d1','93b68b0f34295394b03d4cc712c9fc75',ARRAY[
   [$f$  perform public.reconcile_general_lot_completion(v_piece.pcp_import_batch_id);
$f$,$t$  -- Etapa do meio lida no Posto de Reposição: esta peça ainda impede o lote de fechar; a tarefa da coleta confere depois.
  if current_setting('acprod.replacement_station_read', true) = 'on' and not v_is_complete then return; end if;
  perform public.reconcile_general_lot_completion(v_piece.pcp_import_batch_id);
$t$]]),
  ('private.job_cadence_has_work_v1(text)','1161262ecede54c6984fd7447b514c04','06042d4f3d6cf79c9b83c9bd4d731172',ARRAY[
   [$f$    return exists (select 1 from private.collection_batch_refresh_pending_v1)
$f$,$t$    return exists (select 1 from private.collection_batch_refresh_pending_v1)
        or exists (select 1 from private.collection_batch_refresh_requests_v1)
$t$]])) x(signature,before_md5,after_md5,fragments) LOOP
  target:=r.signature::regprocedure;
  SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT source,meta FROM pg_proc p WHERE p.oid=target;
  IF md5(source)=r.after_md5 THEN CONTINUE; END IF;
  IF md5(source) IS DISTINCT FROM r.before_md5 THEN RAISE EXCEPTION 'STATION_READ_SOURCE_DRIFT %',r.signature; END IF;
  changed:=source;
  FOREACH pairs SLICE 1 IN ARRAY r.fragments LOOP
   IF length(changed)-length(replace(changed,pairs[1],''))<>length(pairs[1]) THEN RAISE EXCEPTION 'STATION_READ_FRAGMENT_DRIFT % %',r.signature,left(pairs[1],60); END IF;
   changed:=replace(changed,pairs[1],pairs[2]);
  END LOOP;
  EXECUTE changed;
  IF md5(pg_get_functiondef(target)) IS DISTINCT FROM r.after_md5 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=target) IS DISTINCT FROM meta THEN
   RAISE EXCEPTION 'STATION_READ_POSTFLIGHT_DRIFT % %',r.signature,md5(pg_get_functiondef(target)); END IF;
  saved:=saved||jsonb_build_object(r.signature,source);
 END LOOP;
 IF NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'STATION_READ_CONTEXT_DRIFT'; END IF;
 IF saved<>'{}'::jsonb THEN
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot) VALUES('replacement_station_fast_read_v1',saved,'{}'::jsonb)
  ON CONFLICT (name) DO UPDATE SET before_snapshot=excluded.before_snapshot,after_snapshot=excluded.after_snapshot;
 END IF;
END $station$;
COMMIT;
