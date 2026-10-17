-- Captured from Supabase uozuzdfvnufsjsonswag, 2026-10-17. Source MD5: 5d0f26a28312e717dbed364f412c4264
CREATE OR REPLACE FUNCTION public.request_piece_replacement(p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
begin
  if not ((select public.can_register_production()) or (select public.can_manage_quality())) then
    raise exception 'PRODUCTION_PERMISSION_REQUIRED' using errcode = '42501';
  end if;
  return public.request_piece_replacement_impl(p_payload);
end;
$function$
