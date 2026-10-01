-- Separately authorized baseline restoration, NOT automatic failure recovery.
-- This removes restrictive workspace policies and restores earlier readers;
-- prefer application rollback while retaining database authorization boundaries.
-- No industrial rows are deleted or rewritten. Keep recalculation ACL hardening.
begin;
set local lock_timeout='3s';
set local statement_timeout='120s';
do $rollback$
declare r record; before_hash text; restored_hash text;
begin
 if to_regclass('private.ws_rollback_functions') is null then raise exception 'WORKSPACE_ROLLBACK_NOT_INSTALLED'; end if;
 if to_regprocedure('private.audit_collection_immediate_release_v1()') is not null then
   before_hash:=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure));
 end if;
 for r in select definition from private.ws_rollback_functions order by signature loop execute r.definition; end loop;
 for r in select relation_name,definition from private.ws_rollback_views order by relation_name loop
   execute format('CREATE OR REPLACE VIEW public.%I AS %s',r.relation_name,r.definition);
 end loop;
 for r in select relation_name from private.ws_relations where kind in('r','p') loop
   execute format('DROP TRIGGER IF EXISTS ws_sector_write_guard ON public.%I',r.relation_name);
   execute format('DROP TRIGGER IF EXISTS ws_link_new_station ON public.%I',r.relation_name);
   execute format('DROP POLICY IF EXISTS workspace_selected_read ON public.%I',r.relation_name);
 end loop;
 for r in select relation_name from private.ws_relations where kind<>'c' loop
   execute format('DROP VIEW IF EXISTS public.ws_data_%I',r.relation_name);
 end loop;
 if before_hash is not null then
   restored_hash:=md5(pg_get_functiondef('private.audit_collection_immediate_release_v1()'::regprocedure));
   update private.collection_immediate_release_snapshot_v1 set expected_audit_function_hash=restored_hash
     where singleton and expected_audit_function_hash=before_hash;
   if not found then raise exception 'WORKSPACE_ROLLBACK_AUDIT_CONFLICT'; end if;
   if not coalesce((private.refresh_collection_immediate_release_snapshot_v1()->>'ready')::boolean,false) then
     raise exception 'WORKSPACE_ROLLBACK_COLLECTION_GATE_FAILED';
   end if;
 end if;
end; $rollback$;
drop function public.get_workspace_release_v1();
drop function private.ws_release();
drop schema sector_workspace cascade;
drop function private.ws_matches(text,jsonb),private.ws_matches_in_sector(uuid,text,jsonb),
 private.ws_guard_write(),private.ws_link_new_station(),private.ws_infer_sector(text,jsonb),
 private.ws_candidate_sectors(text,jsonb),private.ws_requested_sector();
drop table private.ws_ownership,private.ws_relations,private.ws_edges,
 private.ws_rollback_functions,private.ws_rollback_views;
notify pgrst,'reload schema';
commit;
