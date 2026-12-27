-- Reversão de 20261123021737_operator_heartbeat_off_shift_v1, trazida do PR #421.
-- Em produção, só com aprovação: a coleta volta a fechar fora do turno.
--
-- Rollback: o heartbeat volta a encerrar qualquer sessão 30 minutos após o fim
-- do turno cadastrado, inclusive as abertas fora do turno.
do $heartbeat$
declare
  v_identity regprocedure := 'public.heartbeat_operator_session(text)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
begin
  v_source := replace(v_source, '  v_new_expires_at timestamptz;
  v_off_shift boolean;
BEGIN', '  v_new_expires_at timestamptz;
BEGIN');
  v_source := replace(v_source, '  -- Login after the registered shift ended is an off-shift session (1 hour,
  -- renewed by activity), exactly as operator_login_v2 grants it.
  v_off_shift := v_session.shift_ends_at IS NOT NULL
    AND v_session.started_at >= v_session.shift_ends_at;

  IF NOT v_off_shift
     AND v_session.shift_ends_at IS NOT NULL', '  IF v_session.shift_ends_at IS NOT NULL');
  v_source := replace(v_source, '  v_new_expires_at := CASE
    WHEN v_off_shift THEN clock_timestamp() + interval ''1 hour''
    ELSE least(
      clock_timestamp() + interval ''8 hours'',
      coalesce(v_session.shift_ends_at + interval ''30 minutes'', clock_timestamp() + interval ''8 hours'')
    )
  END;', '  v_new_expires_at := least(
    clock_timestamp() + interval ''8 hours'',
    coalesce(v_session.shift_ends_at + interval ''30 minutes'', clock_timestamp() + interval ''8 hours'')
  );');
  v_source := replace(v_source, '      expires_at = v_new_expires_at,
      sync_grace_until = greatest(sync_grace_until, v_new_expires_at)', '      expires_at = v_new_expires_at');
  execute v_source;
end
$heartbeat$;
