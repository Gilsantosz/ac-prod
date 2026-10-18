CREATE OR REPLACE FUNCTION public.has_permission(p_permission_key text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_role text;
  v_permissions jsonb;
  v_active boolean;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN false;
  END IF;

  SELECT role, permissions, active INTO v_role, v_permissions, v_active
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_active = false THEN
    RETURN false;
  END IF;

  IF v_role = 'admin' THEN
    RETURN true;
  END IF;

  RETURN COALESCE((v_permissions ->> p_permission_key)::boolean, false);
END;
$function$
;
