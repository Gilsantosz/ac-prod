-- Rollback of 20261114040000_admin_closure_worker_csv_reopen_v1.
-- Restores every replaced function from the backup taken by the migration.
select cron.unschedule(jobid) from cron.job where jobname='admin-batch-completion-worker-v1';

do $rb$
declare r record; restored integer:=0;
begin
 for r in select name, definition from private.function_definition_backups_v1 where migration='20261114040000' loop
  execute r.definition; restored:=restored+1;
 end loop;
 if restored<7 then raise exception 'Backup incompleto: % funções restauradas', restored; end if;
end $rb$;

drop function if exists private.run_admin_batch_completion_worker_v1(integer);
drop function if exists private.admin_reopen_batch_for_import_v1(uuid);
drop function if exists private.admin_reopen_piece_v1(uuid,uuid);
drop function if exists private.admin_closed_parent_v1(text,uuid);
drop function if exists private.admin_reopen_eligible_v1(uuid,uuid);
drop function if exists private.pcp_history_image_status_cache_put_v1(text,text,jsonb);
drop function if exists private.pcp_history_image_status_cache_get_v1(text,text);
drop function if exists private.pcp_history_image_status_token_v1(uuid[]);
drop function if exists private.pcp_history_image_status_compute_v1(uuid[]);
drop table if exists private.pcp_history_image_status_cache_v1;

delete from private.admin_batch_completion_context where action='reopen';
alter table private.admin_batch_completion_context drop constraint if exists admin_batch_completion_context_action_check;
alter table private.admin_batch_completion_context add constraint admin_batch_completion_context_action_check
  check (action = any (array['confirm','apply','final']));

-- The read indexes are harmless and are kept; drop them only if needed:
-- drop index if exists public.idx_pcp_import_rows_module_v1;
-- drop index if exists public.idx_pcp_import_rows_barcode_normalized_v1;
-- drop index if exists public.idx_pcp_import_rows_barcode_raw_v1;
