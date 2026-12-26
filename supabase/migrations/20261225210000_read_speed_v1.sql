-- Leituras mais rápidas: a mesma regra e o mesmo resultado, com menos trabalho (25/12/2026).
--
-- Medido na produção em 25/12, sem carga, na sessão de um administrador:
--
-- 1. Eventos da coleta (production_collection_events): contar 4.599 linhas levava 1,9 s. A
--    política collection_events_scoped_read chama public.profile_can_access_cell(cell_name), que
--    consulta perfil, setor e células, uma vez POR LINHA (~0,4 ms cada). A lista de células que o
--    perfil pode ler é a mesma para todas as linhas do comando: passa a ser montada uma vez só,
--    do mesmo jeito já usado nos alertas (20261020154729) e na política sector_read_boundary
--    desta mesma tabela.
--      profile_can_access_cell(c)  = c não vazio E existe célula de setor legível com o mesmo nome
--      sector_readable_cell_keys() = os nomes das células de setor legível
--    Com a separação por setor desligada vale a função original, como antes.
-- 2. Etapas de um lote (Painel e Central do turno) e abertura de lote na Consulta: para conferir
--    o setor de ~3.000 peças o planejador lia a posse das 106.927 peças da fábrica e montava uma
--    tabela em memória, 2 a 4 vezes por consulta (~55 ms cada). Com menos memória de trabalho
--    nessas três funções ele procura só as peças do lote, pelo índice que já existe.
-- 3. Consulta sem nenhum texto ou medida digitados: o filtro separava palavras e medidas vazias
--    peça por peça. Sem nada para procurar, a peça que passou nos filtros anteriores passa direto.
-- 4. Diagnóstico dos alertas: cada envio de 50 alertas juntava a assinatura de todo o histórico
--    (20.412 alertas, 19.781 já resolvidos), e o último ainda conferia as regras desligadas em
--    cada um (2,6 s). A reconciliação só mexe em alerta aberto ou com a condição ativa: os
--    resolvidos com a condição encerrada ficam fora da lista, a não ser os do próprio envio.
--
-- Nenhuma permissão, tela, cálculo ou dado muda. Provas: tests/database/read-speed.test.mjs.
-- Revertível por supabase/rollbacks/20261225210000_read_speed_v1.sql
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='60s';

-- Só os alertas que a reconciliação ainda pode mudar (631 de 20.412 em 25/12).
CREATE INDEX IF NOT EXISTS alert_logs_reconcile_scope_v1_idx ON public.alert_logs USING btree (signature)
  WHERE source='mes_diagnostic' AND (resolved IS NOT TRUE OR condition_active IS TRUE);

DO $read_speed$
DECLARE
 item record; definition text; updated text; found_md5 text; saved record; meta jsonb;
 next_qual constant text := $predicate$
 CASE WHEN NOT (SELECT private.sector_access_is_enforced())
  THEN public.profile_can_access_cell(cell_name)
  ELSE nullif(btrim(cell_name),'') IS NOT NULL
   AND lower(regexp_replace(btrim(cell_name),'\s+',' ','g')) IN (SELECT private.sector_readable_cell_keys())
 END
 $predicate$;
BEGIN
 -- 1. A troca só vale com as funções lidas e comparadas; qualquer outra versão cancela.
 FOR item IN SELECT * FROM (VALUES
  ('public.profile_can_access_cell(text)','f7e1e107a40fad798ff3e3146f362c93'),
  ('private.sector_can_read_cell(text)','8d8a9f67c2ddafbc1f3e8b808fee4a79'),
  ('private.sector_readable_cell_keys()','e98dda5503530b4ea809d17d86933f73'),
  ('private.current_profile_authorized_cells()','6a79840a966c5cd53b8610f9bc740f54')
 ) expected(identity,md5_reviewed) LOOP
  IF to_regprocedure(item.identity) IS NULL OR md5(pg_get_functiondef(to_regprocedure(item.identity))) IS DISTINCT FROM item.md5_reviewed THEN
   RAISE EXCEPTION 'READ_SPEED_HELPER_CHANGED: %',item.identity; END IF;
 END LOOP;
 SELECT pg_get_expr(p.polqual,p.polrelid) AS qual,p.polcmd,p.polpermissive,p.polroles INTO saved
  FROM pg_policy p WHERE p.polrelid='public.production_collection_events'::regclass AND p.polname='collection_events_scoped_read';
 IF NOT FOUND OR saved.polcmd<>'r' OR NOT saved.polpermissive OR saved.polroles<>ARRAY['authenticated'::regrole::oid] THEN
  RAISE EXCEPTION 'READ_SPEED_POLICY_METADATA_CHANGED'; END IF;
 IF saved.qual NOT LIKE '%sector_readable_cell_keys%' THEN
  IF regexp_replace(saved.qual,'^public\.','') IS DISTINCT FROM 'profile_can_access_cell(cell_name)' THEN
   RAISE EXCEPTION 'READ_SPEED_POLICY_CHANGED'; END IF;
  EXECUTE format('ALTER POLICY collection_events_scoped_read ON public.production_collection_events USING (%s)',next_qual);
 END IF;

 -- 3 e 4. Troca só o trecho anunciado de cada função e confere o texto antes e depois.
 FOR item IN SELECT * FROM (VALUES
  ('private.consultation_matches_v2(jsonb,text[],text,boolean,jsonb)','2c0a43dbbcaa5df307b71f1dddc408c4','-- sem-busca-v1',
$old$ terms:=regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'descriptionSearch')),'\s+');
$old$,
$new$ -- sem-busca-v1: sem texto nem medida para procurar, nada do que vem abaixo pode recusar a peça.
 IF coalesce(filters->>'descriptionSearch','')='' AND coalesce(filters->>'search','')=''
  AND (NOT filters ? 'measure' OR filters->'measure' IN ('null'::jsonb,'{"completed":[],"prefix":null}'::jsonb)) THEN RETURN true; END IF;
 terms:=regexp_split_to_array(btrim(private.consultation_fold_v2(filters->>'descriptionSearch')),'\s+');
$new$),
  ('public.reconcile_mes_alert_config_batch_v1(jsonb,text[],boolean,text)','41043536a727b5107b916b58f363fe94','-- escopo-aberto-v1',
$old$ SELECT signatures||coalesce(array_agg(l.signature),ARRAY[]::text[]) INTO signatures
 FROM public.alert_logs l WHERE l.source='mes_diagnostic' AND (
$old$,
$new$ -- escopo-aberto-v1: a reconciliação só muda alerta aberto ou com a condição ativa. O histórico já
 -- encerrado fica fora da lista, menos o que este envio reabre. A trava é a mesma que a
 -- reconciliação toma em seguida: nenhum outro diagnóstico muda os alertas entre a lista e o uso.
 PERFORM pg_advisory_xact_lock(hashtext('public.reconcile_mes_alerts/'||private.ws_requested_sector()::text));
 SELECT signatures||coalesce(array_agg(l.signature),ARRAY[]::text[]) INTO signatures
 FROM (
  SELECT o.signature,o.metadata,o.cell FROM public.alert_logs o
  WHERE o.source='mes_diagnostic' AND (o.resolved IS NOT TRUE OR o.condition_active IS TRUE)
  UNION ALL
  SELECT d.signature,d.metadata,d.cell FROM public.alert_logs d
  WHERE d.source='mes_diagnostic' AND d.resolved IS TRUE AND d.condition_active IS NOT TRUE
   AND d.signature=ANY(ARRAY(SELECT btrim(sent.value->>'signature') FROM jsonb_array_elements(p_alerts) sent))
 ) l WHERE (
$new$)
 ) changes(identity,before_md5,marker,old_part,new_part) LOOP
  definition:=pg_get_functiondef(item.identity::regprocedure);
  IF strpos(definition,item.marker)>0 THEN CONTINUE; END IF; -- já aplicada
  found_md5:=md5(definition);
  IF found_md5<>item.before_md5 THEN RAISE EXCEPTION 'READ_SPEED_SOURCE_CHANGED: % %',item.identity,found_md5; END IF;
  IF (length(definition)-length(replace(definition,item.old_part,'')))<>length(item.old_part) THEN
   RAISE EXCEPTION 'READ_SPEED_FRAGMENT_NOT_UNIQUE: %',item.identity; END IF;
  updated:=replace(definition,item.old_part,item.new_part);
  SELECT to_jsonb(p)-'prosrc' INTO meta FROM pg_proc p WHERE p.oid=item.identity::regprocedure;
  EXECUTE updated; -- dono, permissões e atributos são preservados
  IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=item.identity::regprocedure) IS DISTINCT FROM meta
   OR pg_get_functiondef(item.identity::regprocedure) IS DISTINCT FROM updated THEN
   RAISE EXCEPTION 'READ_SPEED_VERIFICATION_FAILED: %',item.identity; END IF;
 END LOOP;
END $read_speed$;

-- 2. Ajuste do planejador, só dentro destas funções. Com 2 MB a posse de todas as peças da
--    fábrica não cabe na tabela em memória, e a conferência passa a ser peça a peça, pelo índice.
ALTER FUNCTION public.get_lot_route_stage_progress(uuid) SET work_mem TO '2MB';
ALTER FUNCTION public.get_lot_route_stage_progress(uuid) SET hash_mem_multiplier TO '1';
ALTER FUNCTION private.consultation_authorized_features_v2(text,uuid,uuid,integer,jsonb) SET work_mem TO '2MB';
ALTER FUNCTION private.consultation_authorized_features_v2(text,uuid,uuid,integer,jsonb) SET hash_mem_multiplier TO '1';
