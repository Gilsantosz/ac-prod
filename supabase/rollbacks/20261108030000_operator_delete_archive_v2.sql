-- Restaura a exclusão física anterior de operadores (sujeita a tempo limite).
BEGIN;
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
BEGIN
  IF auth.uid() IS NULL OR public.get_my_role() <> 'admin' THEN
    RAISE EXCEPTION 'Apenas administradores podem excluir operadores.';
  END IF;

  SELECT * INTO v_operator
  FROM sector_workspace.operators
  WHERE id = p_operator_id
  FOR UPDATE;

  IF NOT FOUND THEN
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
    'RPC', jsonb_build_object('name', v_operator.name, 'login_name', v_operator.login_name), true
  );

  DELETE FROM public.operators WHERE id = p_operator_id;

  RETURN jsonb_build_object('success', true, 'deleted_id', p_operator_id);
END;
$function$;
NOTIFY pgrst, 'reload schema';
COMMIT;
