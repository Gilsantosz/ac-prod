-- Restore the original internal-only contract without changing the function
-- body or immutable collection audit hashes. Definer station callers retain access.
begin;
revoke execute on function public.recalculate_replacement_lot_v2(uuid) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
