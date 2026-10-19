begin;
-- Cell-independent whole-lot access is granted by the requested operational
-- roles. An explicit CSV flag on a viewer retains its previous cell boundary.
do $upgrade$
declare definition text;
begin
 if md5(pg_get_functiondef('private.external_packaging_authorize(uuid,boolean)'::regprocedure)) is distinct from '5e1d6254028fc615815c59d7401970d3'
  or (select proacl::text from pg_proc where oid='private.external_packaging_authorize(uuid,boolean)'::regprocedure) is distinct from '{postgres=X/postgres}' then raise exception 'OPERATIONAL_SCOPE_SOURCE_DRIFT';end if;
 definition:=pg_get_functiondef('private.external_packaging_authorize(uuid,boolean)'::regprocedure);
 execute replace(definition,
  $old$(not private.external_packaging_can_manage() and l.id not in(select public.current_profile_readable_lot_ids()))$old$,
  $new$(actor.role not in('operator','supervisor','quality_manager','manager','admin') and l.id not in(select public.current_profile_readable_lot_ids()))$new$);
end $upgrade$;
notify pgrst,'reload schema';
commit;
