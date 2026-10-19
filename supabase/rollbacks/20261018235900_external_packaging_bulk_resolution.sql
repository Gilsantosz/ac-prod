begin;
-- Removing this convenience endpoint preserves all recorded decisions and files.
drop function public.resolve_external_packaging_many_v1(uuid,integer[],text);
notify pgrst,'reload schema';
commit;
