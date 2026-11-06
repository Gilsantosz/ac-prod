-- CSV de faltantes: cada etapa de aplicação passa de "até 25 peças ou 1 s" para
-- "até 100 peças ou 3 s". Medido em produção: ~110 etapas de ~1,2 s por arquivo
-- (~2.200 peças), ou seja ~2,5 min em média. Com etapas maiores o custo fixo de
-- cada etapa (autorização, trava do lote, validação, contagem final) é pago ~4x
-- menos vezes. Contrapartida aceita: uma leitura de coletor numa peça do mesmo
-- lote pode esperar até ~3 s enquanto a etapa roda. Nenhuma validação muda; a
-- etapa continua parando só entre peças totalmente auditadas.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'private.external_packaging_apply(uuid)'::regprocedure;
  d text := pg_get_functiondef(fn);
  before_meta jsonb;
  f_limit constant text := 'order by piece_id,id limit 25 for update loop';
  f_box constant text := E'  EXIT WHEN clock_timestamp()-chunk_started >= interval ''1 second'';\n';
BEGIN
  IF position('order by piece_id,id limit 100 for update loop' in d) > 0 THEN RETURN; END IF;
  IF (length(d) - length(replace(d, f_limit, ''))) / length(f_limit) <> 1
     OR (length(d) - length(replace(d, f_box, ''))) / length(f_box) <> 1 THEN
    RAISE EXCEPTION 'EXTERNAL_APPLY_SOURCE_CHANGED';
  END IF;
  SELECT to_jsonb(p) - 'prosrc' INTO before_meta FROM pg_proc p WHERE p.oid = fn;
  d := replace(d, f_limit, 'order by piece_id,id limit 100 for update loop');
  d := replace(d, f_box, E'  EXIT WHEN clock_timestamp()-chunk_started >= interval ''3 seconds'';\n');
  EXECUTE d;
  IF (SELECT to_jsonb(p) - 'prosrc' FROM pg_proc p WHERE p.oid = fn) IS DISTINCT FROM before_meta THEN
    RAISE EXCEPTION 'EXTERNAL_APPLY_METADATA_CHANGED';
  END IF;
END
$migration$;
