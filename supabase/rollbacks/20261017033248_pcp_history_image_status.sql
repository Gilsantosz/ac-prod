begin;
drop function if exists public.get_pcp_history_image_status(uuid[]);
notify pgrst,'reload schema';
commit;
