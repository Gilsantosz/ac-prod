-- Já aplicada em produção em 23/11/2026 (schema_migrations, versão 20261123021737).
-- Trazida do PR #421 em 26/12/2026 só para o repositório refletir o banco.
-- No PR o arquivo se chamava 20261123021500; aqui usa a versão registrada no banco.
-- Conferida em 26/12/2026: as funções em produção correspondem a este SQL.
-- Não reaplicar em produção. O corpo anterior desta função (md5 f64a47b6...) não
-- está no repositório; num banco montado só pela main ela para com SOURCE_DRIFT.
--
-- Coleta fechando sozinha a cada ~5 minutos fora do turno cadastrado.
--
-- operator_login_v2 aceita uma sessão fora do turno do operador (hora extra,
-- troca de turno, teste) com validade de 1 hora. O heartbeat, porém, comparava a
-- sessão com o fim do turno cadastrado: no primeiro batimento (5 min) devolvia
-- SHIFT_ENDED e o app encerrava a sessão e saía da coleta. Visto em produção em
-- 23/11/2026: operador do 1º Turno (fim 14h) logado às 22h50 no Bordo teve a
-- sessão encerrada às 01:55, 02:02 e 02:07 UTC.
--
-- Agora a sessão aberta depois do fim do turno segue a regra do login: cada
-- batimento a renova por 1 hora a partir de agora. Sessões abertas dentro do
-- turno continuam terminando 30 minutos após o fim do turno, como antes.
-- heartbeat_collection_team_v1 delega a esta função e herda a correção.
do $heartbeat$
declare
  v_identity regprocedure := 'public.heartbeat_operator_session(text)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
  v_old_declare constant text := '  v_new_expires_at timestamptz;
BEGIN';
  v_new_declare constant text := '  v_new_expires_at timestamptz;
  v_off_shift boolean;
BEGIN';
  v_old_check constant text := '  IF v_session.shift_ends_at IS NOT NULL
     AND clock_timestamp() >= v_session.shift_ends_at + interval ''30 minutes'' THEN';
  v_new_check constant text := '  -- Login after the registered shift ended is an off-shift session (1 hour,
  -- renewed by activity), exactly as operator_login_v2 grants it.
  v_off_shift := v_session.shift_ends_at IS NOT NULL
    AND v_session.started_at >= v_session.shift_ends_at;

  IF NOT v_off_shift
     AND v_session.shift_ends_at IS NOT NULL
     AND clock_timestamp() >= v_session.shift_ends_at + interval ''30 minutes'' THEN';
  v_old_expiry constant text := '  v_new_expires_at := least(
    clock_timestamp() + interval ''8 hours'',
    coalesce(v_session.shift_ends_at + interval ''30 minutes'', clock_timestamp() + interval ''8 hours'')
  );

  UPDATE public.operator_sessions
  SET last_seen_at = clock_timestamp(),
      expires_at = v_new_expires_at
  WHERE id = v_session.id;';
  v_new_expiry constant text := '  v_new_expires_at := CASE
    WHEN v_off_shift THEN clock_timestamp() + interval ''1 hour''
    ELSE least(
      clock_timestamp() + interval ''8 hours'',
      coalesce(v_session.shift_ends_at + interval ''30 minutes'', clock_timestamp() + interval ''8 hours'')
    )
  END;

  UPDATE public.operator_sessions
  SET last_seen_at = clock_timestamp(),
      expires_at = v_new_expires_at,
      sync_grace_until = greatest(sync_grace_until, v_new_expires_at)
  WHERE id = v_session.id;';
begin
  if position('v_off_shift boolean' in v_source) > 0 then
    return; -- already applied
  end if;
  if md5(v_source) <> 'f64a47b6378db4102f3d46dc96398eaf'
     or position(v_old_declare in v_source) = 0
     or position(v_old_check in v_source) = 0
     or position(v_old_expiry in v_source) = 0 then
    raise exception 'OPERATOR_HEARTBEAT_SOURCE_DRIFT';
  end if;
  execute replace(replace(replace(v_source, v_old_declare, v_new_declare), v_old_check, v_new_check), v_old_expiry, v_new_expiry);
  if position('v_off_shift boolean' in pg_get_functiondef(v_identity)) = 0 then
    raise exception 'OPERATOR_HEARTBEAT_NOT_APPLIED';
  end if;
end
$heartbeat$;
