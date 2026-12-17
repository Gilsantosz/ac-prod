-- Avisos ao vivo do Posto de Reposição para quem opera o posto. A regra do canal replacement:cell:<célula> só aceitava
-- administrador, gerente, supervisor ou colaborador com conta própria (operators.profile_id). O posto, porém, identifica
-- o colaborador por login e matrícula, numa sessão operacional: em 17/12/2026, na produção, nenhum dos 8 colaboradores
-- liberados tinha conta própria, e 48 dos 90 acessos ao posto em 60 dias eram de contas da Qualidade. Para elas a tela
-- mostrava "Realtime da célula: Indisponível" e a fila só mudava a cada minuto ou depois de uma leitura.
-- Agora a sessão aberta na célula também vale, com as mesmas exigências da leitura. Os acessos de antes não mudam.
-- A conferência fica numa função interna porque essas contas não enxergam os vínculos dos colaboradores.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';

CREATE OR REPLACE FUNCTION private.can_hear_replacement_cell_v1(p_topic text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
 SELECT EXISTS(
  SELECT 1 FROM public.operator_sessions s
  JOIN public.profiles p ON p.id=s.auth_user_id AND p.active IS DISTINCT FROM false
  JOIN public.operators o ON o.id=s.operator_id AND o.active IS TRUE AND coalesce(o.login_enabled,true) AND o.replacement_enabled IS TRUE
  JOIN public.cells c ON c.id=s.cell_id AND c.active IS TRUE
  JOIN public.operator_cell_assignments a ON a.operator_id=o.id AND a.cell_id=c.id AND a.active IS TRUE
   AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())
  WHERE s.auth_user_id=auth.uid() AND p_topic='replacement:cell:'||s.cell_id::text
   AND s.ended_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
   AND private.sector_can_read_cell(c.name) AND private.sector_can_read_operator(o.id));
$function$;
REVOKE ALL ON FUNCTION private.can_hear_replacement_cell_v1(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION private.can_hear_replacement_cell_v1(text) TO authenticated;

DO $notices$
DECLARE before_text text; after_text text;
BEGIN
 IF current_user<>'postgres' THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_AUTHORITY_DRIFT'; END IF;
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT before_text FROM pg_policy WHERE polrelid='realtime.messages'::regclass AND polname='replacement_cell_broadcast_read';
 IF before_text NOT LIKE '%private.can_hear_replacement_cell_v1(%' THEN
  IF md5(before_text) IS DISTINCT FROM '4e60239477eabbe799068a0c68dd1293' THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_POLICY_DRIFT %',md5(before_text); END IF;
  EXECUTE format($p$ALTER POLICY replacement_cell_broadcast_read ON realtime.messages USING ((%s) OR (extension='broadcast' AND (SELECT realtime.topic()) LIKE 'replacement:cell:%%' AND (SELECT private.can_hear_replacement_cell_v1((SELECT realtime.topic())))))$p$,before_text);
  INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot) VALUES('replacement_station_live_notices_v1',jsonb_build_object('replacement_cell_broadcast_read',before_text),'{}'::jsonb)
  ON CONFLICT (name) DO UPDATE SET before_snapshot=excluded.before_snapshot,after_snapshot=excluded.after_snapshot;
 END IF;
 SELECT pg_get_expr(polqual,polrelid) INTO STRICT after_text FROM pg_policy WHERE polrelid='realtime.messages'::regclass AND polname='replacement_cell_broadcast_read';
 IF md5(after_text) IS DISTINCT FROM '04e705ee76375986ace4132d46bfbacc' THEN RAISE EXCEPTION 'REPLACEMENT_NOTICES_POSTFLIGHT_DRIFT %',md5(after_text); END IF;
END $notices$;
COMMIT;
