-- Excluir colaborador/operador: a exclusão física disparava SET NULL em todas as
-- tabelas de produção (leituras, apontamentos, eventos), cada uma com gatilhos
-- pesados, e estourava o tempo limite — o colaborador nunca saía da lista.
-- Agora a exclusão arquiva: o cadastro some das listas, o acesso e as sessões
-- são encerrados, login e matrícula ficam livres para um novo cadastro, e o
-- histórico produtivo continua apontando para a mesma pessoa.
BEGIN;
SET LOCAL lock_timeout='5s';
CREATE OR REPLACE FUNCTION public.admin_delete_operator(p_operator_id uuid, p_confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'auth'
AS $function$
DECLARE
  v_operator public.operators%ROWTYPE;
  v_actor_name text;
  v_actor_email text;
  v_employees integer := 0;
BEGIN
  IF auth.uid() IS NULL OR public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Apenas administradores podem excluir operadores.';
  END IF;

  SELECT * INTO v_operator
  FROM sector_workspace.operators
  WHERE id = p_operator_id
  FOR UPDATE;

  IF NOT FOUND OR v_operator.deactivated_at IS NOT NULL THEN
    RAISE EXCEPTION 'Operador não encontrado.';
  END IF;

  IF btrim(COALESCE(p_confirmation, '')) <> v_operator.name THEN
    RAISE EXCEPTION 'Confirmação inválida. Digite exatamente o nome do operador.';
  END IF;

  SELECT name, email INTO v_actor_name, v_actor_email
  FROM sector_workspace.profiles WHERE id = auth.uid();

  INSERT INTO public.system_audit_logs (
    user_id, user_name, user_email, user_role, action, entity,
    entity_id, entity_label, page, route, method, old_value, success
  ) VALUES (
    auth.uid(), v_actor_name, v_actor_email, 'admin', 'delete', 'operator',
    v_operator.id::text, v_operator.name, 'Gestão de Operadores', '/operadores',
    'RPC', jsonb_build_object('name', v_operator.name, 'login_name', v_operator.login_name,
      'registration', v_operator.registration, 'mode', 'archive'), true
  );

  -- Acesso encerrado. Login, matrícula e perfil são liberados para um novo cadastro;
  -- a matrícula original continua em "registration" para consulta histórica.
  UPDATE public.operators SET
    active = false,
    login_enabled = false,
    replacement_enabled = false,
    deactivated_at = clock_timestamp(),
    deactivated_by = auth.uid(),
    login_name = left(coalesce(login_name, 'operador'), 40) || '.arquivado.' || left(id::text, 8),
    registration_normalized = NULL,
    profile_id = NULL,
    failed_login_count = 0,
    locked_until = NULL
  WHERE id = p_operator_id;

  UPDATE public.operator_sessions SET ended_at = clock_timestamp(), end_reason = 'operator_deleted'
  WHERE operator_id = p_operator_id AND ended_at IS NULL;
  DELETE FROM public.operator_cell_assignments WHERE operator_id = p_operator_id;
  DELETE FROM public.operator_machine_assignments WHERE operator_id = p_operator_id;
  DELETE FROM public.workstation_operator_authorizations WHERE operator_id = p_operator_id;

  -- O colaborador vinculado sai do cadastro ativo de Pessoas (férias e histórico preservados).
  UPDATE public.hr_employees SET active = false, revision = revision + 1, updated_at = clock_timestamp()
  WHERE operator_id = p_operator_id AND active IS TRUE;
  GET DIAGNOSTICS v_employees = ROW_COUNT;

  RETURN jsonb_build_object('success', true, 'deleted_id', p_operator_id, 'archived', true,
    'employees_deactivated', v_employees);
END;
$function$;
NOTIFY pgrst, 'reload schema';
COMMIT;
