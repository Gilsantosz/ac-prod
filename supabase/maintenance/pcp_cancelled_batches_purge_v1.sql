-- Apaga do banco as importações PCP que a regra antiga só CANCELOU ao serem
-- excluídas (nota "[CANCELAMENTO] Produção iniciada"). Rodar UMA vez, depois
-- de aplicar 20261206170000_pcp_batch_delete_full_purge_v1.sql, pelo sqlgate.
--
-- Usa a própria public.delete_promob_import_batch (mesmas travas, recibo e
-- auditoria), agindo em nome de um administrador ativo e no setor dono de
-- cada importação. Troque :admin_id pelo id do perfil admin que assina a
-- limpeza antes de rodar. Tudo numa transação: qualquer erro desfaz tudo.
--
-- Prévia (só leitura):
--   SELECT b.id,b.general_lot_code,b.file_name,o.sector_id
--   FROM public.promob_import_batches b
--   LEFT JOIN private.ws_ownership o ON o.relation_name='promob_import_batches' AND o.resource_id=b.id::text
--   WHERE b.status='cancelled' AND b.notes LIKE '%[CANCELAMENTO] Produção iniciada%';
--
-- Os arquivos de Storage listados no recibo (private.pcp_import_deletion_objects)
-- ficam para a limpeza normal pela tela ("Concluir limpeza") ou podem ser
-- removidos depois pelo job de manutenção do Storage.
BEGIN;
SET LOCAL statement_timeout='600s';
SET LOCAL lock_timeout='5s';
DO $purge$
DECLARE
 admin_id uuid:=':admin_id';
 item record; outcome jsonb; total integer:=0;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=admin_id AND active IS TRUE AND role='admin') THEN
  RAISE EXCEPTION 'Informe o id de um perfil admin ativo em :admin_id.';
 END IF;
 FOR item IN
  SELECT b.id,o.sector_id FROM public.promob_import_batches b
  JOIN private.ws_ownership o ON o.relation_name='promob_import_batches' AND o.resource_id=b.id::text
  WHERE b.status='cancelled' AND b.notes LIKE '%[CANCELAMENTO] Produção iniciada%'
  ORDER BY b.created_at
 LOOP
  PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',admin_id,'role','authenticated')::text,true);
  PERFORM set_config('request.jwt.claim.sub',admin_id::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  PERFORM set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||item.sector_id)::text,true);
  outcome:=public.delete_promob_import_batch(item.id);
  IF outcome->>'mode' IS DISTINCT FROM 'hard_deleted' THEN
   RAISE EXCEPTION 'Importação % não foi apagada: %',item.id,outcome;
  END IF;
  total:=total+1;
  RAISE NOTICE 'apagada % (% peças, % leituras)',item.id,outcome->>'deleted_pieces',outcome->>'deleted_readings';
 END LOOP;
 RAISE NOTICE 'importações canceladas apagadas: %',total;
END $purge$;
COMMIT;
