begin;
-- Operational accounts may upload, review and apply the official lot report.
-- This is a whole-lot operation within an authorized sector, independent of the
-- operator's current cell. Authentication, active account, page and sector
-- access, complete sector ownership and source/physical validations remain.
do $guard$ begin
 if md5(pg_get_functiondef('private.external_packaging_authorize(uuid,boolean)'::regprocedure)) is distinct from '9caa223573fda50ed4ee703d1c3d3fae'
  or md5(pg_get_functiondef('private.external_packaging_get(uuid,integer)'::regprocedure)) is distinct from '7afb0e2ba693177448e283560551ccf0' then raise exception 'OPERATIONAL_CSV_SOURCE_DRIFT';end if;
 if (select proacl::text from pg_proc where oid='private.external_packaging_authorize(uuid,boolean)'::regprocedure) is distinct from '{postgres=X/postgres}'
  or (select proacl::text from pg_proc where oid='private.external_packaging_get(uuid,integer)'::regprocedure) is distinct from '{postgres=X/postgres,authenticated=X/postgres}' then raise exception 'OPERATIONAL_CSV_ACL_DRIFT';end if;
end $guard$;
create function private.external_packaging_can_manage() returns boolean
language sql stable security definer set search_path=pg_catalog as $function$
 select coalesce((select p.active is true and (p.role in('operator','supervisor','quality_manager','manager','admin')
  or p.permissions->'manage_external_packaging'='true'::jsonb) from public.profiles p where p.id=auth.uid()),false)
$function$;
revoke all on function private.external_packaging_can_manage() from public,anon,authenticated,service_role;
do $upgrade$
declare definition text;
begin
 definition:=pg_get_functiondef('private.external_packaging_authorize(uuid,boolean)'::regprocedure);
 definition:=replace(definition,$old$not coalesce(actor.role='admin' or actor.permissions->'manage_external_packaging'='true'::jsonb,false)$old$,
  $new$not private.external_packaging_can_manage()$new$);
 definition:=replace(definition,$old$or l.id not in(select public.current_profile_readable_lot_ids())$old$,
  $new$or (not private.external_packaging_can_manage() and l.id not in(select public.current_profile_readable_lot_ids()))$new$);
 execute definition;
 definition:=pg_get_functiondef('private.external_packaging_get(uuid,integer)'::regprocedure);
 definition:=replace(definition,$old$role='admin' or permissions->'manage_external_packaging'='true'::jsonb$old$,
  $new$private.external_packaging_can_manage()$new$);
 execute definition;
end $upgrade$;
notify pgrst,'reload schema';
commit;
