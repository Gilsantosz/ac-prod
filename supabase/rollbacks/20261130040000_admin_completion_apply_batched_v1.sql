do $rollback$
declare src text;
begin
 select definition into src from private.function_source_backup_v1 where name = 'private.admin_batch_completion_apply(uuid)';
 if src is null then raise exception 'Sem cópia do corpo original de admin_batch_completion_apply.'; end if;
 execute src;
end $rollback$;
drop function if exists private.admin_completion_batched_source_v1(text);
