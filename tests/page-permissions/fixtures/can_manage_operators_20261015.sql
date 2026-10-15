CREATE OR REPLACE FUNCTION public.can_manage_operators()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  select exists (
    select 1
    from sector_workspace.profiles profile
    where profile.id = auth.uid()
      and profile.active is true
      and (
        profile.role in ('admin', 'manager')
        or coalesce((profile.permissions ->> 'manage_operators')::boolean, false)
        or coalesce((profile.permissions ->> 'manage_users')::boolean, false)
      )
  );
$function$
