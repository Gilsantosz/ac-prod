-- Conclusão do lote geral (importação do PCP):
-- 1) Itens fora da rastreabilidade (vidros, espelhos, ferragens: produtos do
--    relatório oficial sem peça física no PCP, contados em
--    documented_missing_parts) deixam de segurar a conclusão. O lote conclui
--    quando todas as peças rastreáveis estão concluídas — o mesmo critério do
--    lote 16033, onde só a peça rastreável aparece como pendente. Os itens
--    continuam registrados como faltantes no relatório (decisões, consulta e
--    documented_missing_parts não mudam).
-- 2) production_completed_at registra quando o lote ficou concluído (ou foi
--    encerrado). Os cards de lotes mostram o lote concluído por 1 dia e depois
--    ele fica só no Histórico do PCP.
-- Revoga a regra de 20261029010126_documented_missing_batch_closure apenas no
-- arquivamento; nenhum total físico, decisão ou encerramento administrativo muda.
SET LOCAL lock_timeout='5s';

DO $guard$
BEGIN
 IF md5((SELECT pg_get_expr(d.adbin,d.adrelid) FROM pg_attrdef d JOIN pg_attribute a ON a.attrelid=d.adrelid AND a.attnum=d.adnum
   WHERE a.attrelid='public.promob_import_batches'::regclass AND a.attname='production_archived'))
   IS DISTINCT FROM '7f310278a43582a83da231efc5724510' THEN
  RAISE EXCEPTION 'LOT_COMPLETION_ARCHIVE_EXPRESSION_DRIFT';
 END IF;
 IF md5(pg_get_viewdef('sector_workspace.promob_import_batches'::regclass,true)) IS DISTINCT FROM '98f7f02d54c14ac7c74adef7480e0935' THEN
  RAISE EXCEPTION 'LOT_COMPLETION_WORKSPACE_VIEW_DRIFT';
 END IF;
 IF current_setting('server_version_num')::integer<170000 THEN RAISE EXCEPTION 'POSTGRES_17_REQUIRED'; END IF;
END $guard$;

ALTER TABLE public.promob_import_batches ADD COLUMN production_completed_at timestamptz;

ALTER TABLE public.promob_import_batches ALTER COLUMN production_archived SET EXPRESSION AS (
 (production_closed_at IS NOT NULL) OR ((NOT production_closure_pending)
  AND COALESCE(total_parts,0)>0
  AND COALESCE(completed_parts,0)>=COALESCE(total_parts,0))
);

-- Mesma condição da coluna gerada (que não é visível num BEFORE trigger).
-- O servidor é a única fonte da data: o valor enviado por um cliente é ignorado.
CREATE FUNCTION private.stamp_production_completed_at_v1()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $function$
DECLARE done boolean;
BEGIN
 done:=NEW.production_closed_at IS NOT NULL OR ((NOT coalesce(NEW.production_closure_pending,false))
  AND coalesce(NEW.total_parts,0)>0 AND coalesce(NEW.completed_parts,0)>=coalesce(NEW.total_parts,0));
 IF NOT done THEN
  NEW.production_completed_at:=NULL;
 ELSIF TG_OP='UPDATE' AND OLD.production_completed_at IS NOT NULL THEN
  NEW.production_completed_at:=OLD.production_completed_at;
 ELSE
  NEW.production_completed_at:=coalesce(NEW.production_closed_at,now());
 END IF;
 RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION private.stamp_production_completed_at_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER zzz_production_completed_at_v1
 BEFORE INSERT OR UPDATE ON public.promob_import_batches
 FOR EACH ROW EXECUTE FUNCTION private.stamp_production_completed_at_v1();

-- Lotes já encerrados: data do encerramento. Lotes que passam a concluídos
-- agora (peças rastreáveis prontas, só itens fora da rastreabilidade): agora,
-- para aparecerem 1 dia como concluídos nos cards.
UPDATE public.promob_import_batches SET production_completed_at=coalesce(production_closed_at,now())
WHERE production_archived AND production_completed_at IS NULL;

-- Expõe a data na visão do setor sem trocar dono, ACL ou as colunas existentes.
DO $view$
DECLARE columns text;
BEGIN
 SELECT string_agg('r.'||quote_ident(attname),',' ORDER BY attnum) INTO columns FROM pg_attribute
 WHERE attrelid='sector_workspace.promob_import_batches'::regclass AND attnum>0 AND NOT attisdropped;
 EXECUTE 'CREATE OR REPLACE VIEW sector_workspace.promob_import_batches AS SELECT '||columns||',r.production_completed_at
 FROM public.promob_import_batches r WHERE private.ws_matches_in_sector((SELECT private.ws_requested_sector()),''promob_import_batches'',to_jsonb(r.*))';
END $view$;

-- "Lotes em andamento" da Consulta: além dos lotes abertos, mostra por 1 dia
-- os concluídos (com o estado de concluído no card).
DO $list$
DECLARE
 fn regprocedure:='public.list_order_consultation_lots_v1(integer,timestamptz,uuid,text)'::regprocedure;
 d text; before_meta jsonb;
 old_where constant text := E'      AND batch.production_archived IS NOT TRUE\n      AND batch.production_closed_at IS NULL\n      AND EXISTS (';
 new_where constant text := E'      AND ((batch.production_completed_at IS NOT NULL AND batch.production_completed_at > now() - interval ''1 day'')\n       OR (batch.production_archived IS NOT TRUE\n      AND batch.production_closed_at IS NULL\n      AND EXISTS (';
 old_tail constant text := E'            NOT IN (''completed'', ''closed'', ''shipped'', ''cancelled'', ''canceled'')\n      )\n';
 new_tail constant text := E'            NOT IN (''completed'', ''closed'', ''shipped'', ''cancelled'', ''canceled'')\n      )))\n';
BEGIN
 d:=pg_get_functiondef(fn);
 IF (length(d)-length(replace(d,old_where,'')))/length(old_where)<>1
  OR (length(d)-length(replace(d,old_tail,'')))/length(old_tail)<>1 THEN
  RAISE EXCEPTION 'ORDER_CONSULTATION_LOTS_SOURCE_CHANGED';
 END IF;
 SELECT to_jsonb(p)-'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid=fn;
 EXECUTE replace(replace(d,old_where,new_where),old_tail,new_tail);
 IF (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=fn) IS DISTINCT FROM before_meta THEN
  RAISE EXCEPTION 'ORDER_CONSULTATION_LOTS_METADATA_CHANGED';
 END IF;
END $list$;

ANALYZE public.promob_import_batches;
