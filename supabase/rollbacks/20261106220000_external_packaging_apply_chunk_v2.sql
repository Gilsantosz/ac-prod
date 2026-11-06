-- Desfaz 20261106220000: volta para até 25 peças ou 1 s por etapa.
DO $rollback$
DECLARE
  fn regprocedure := 'private.external_packaging_apply(uuid)'::regprocedure;
  d text := pg_get_functiondef(fn);
BEGIN
  IF position('order by piece_id,id limit 100 for update loop' in d) = 0 THEN RETURN; END IF;
  d := replace(d, 'order by piece_id,id limit 100 for update loop', 'order by piece_id,id limit 25 for update loop');
  d := replace(d, E'  EXIT WHEN clock_timestamp()-chunk_started >= interval ''3 seconds'';\n',
                  E'  EXIT WHEN clock_timestamp()-chunk_started >= interval ''1 second'';\n');
  EXECUTE d;
END
$rollback$;
