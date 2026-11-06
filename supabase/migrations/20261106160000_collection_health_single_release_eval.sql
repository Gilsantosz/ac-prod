-- Desempenho da conferência da coleta (cron a cada minuto, ~11 s por execução).
-- get_public_collection_release() era avaliada duas vezes porque o CTE legacy_release,
-- citado uma vez no FROM, é embutido e a chamada se repete em cada uso de .value.
-- MATERIALIZED avalia uma vez. Nada mais muda: assinatura, dono, ACL, SECURITY DEFINER,
-- search_path, flags e resultado são os mesmos.
BEGIN;
SET LOCAL lock_timeout='3s';
DO $fix$
DECLARE
  def text := pg_get_functiondef('public.get_public_collection_runtime_health_pre_initplan_v3()'::regprocedure);
  old_fragment constant text := 'legacy_release AS (';
  new_fragment constant text := 'legacy_release AS MATERIALIZED (';
  acl_before aclitem[];
BEGIN
  IF (length(def) - length(replace(def, old_fragment, ''))) / length(old_fragment) <> 1 THEN
    RAISE EXCEPTION 'Trecho legacy_release não encontrado exatamente uma vez; nada alterado.';
  END IF;
  SELECT proacl INTO acl_before FROM pg_proc WHERE oid='public.get_public_collection_runtime_health_pre_initplan_v3()'::regprocedure;
  EXECUTE replace(def, old_fragment, new_fragment);
  IF (SELECT proacl FROM pg_proc WHERE oid='public.get_public_collection_runtime_health_pre_initplan_v3()'::regprocedure) IS DISTINCT FROM acl_before THEN
    RAISE EXCEPTION 'Permissões mudaram; revertendo.';
  END IF;
END $fix$;
COMMIT;
