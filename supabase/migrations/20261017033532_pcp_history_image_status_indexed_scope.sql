begin;
do $patch$
declare identity regprocedure:='public.get_pcp_history_image_status(uuid[])'::regprocedure;
 source text:=pg_get_functiondef(identity);
begin
 if md5(source)<>'35c92b678967adcd0b19aff289413f0f' then
   if position('from public.pcp_import_rows r join visible_batches' in source)>0 then return;end if;
   raise exception 'PCP_IMAGE_HISTORY_SOURCE_CHANGED';
 end if;
 -- The public table already enforces the identical restrictive workspace RLS.
 -- Avoid a second security-barrier view that blocks batch-index pushdown.
 source:=replace(source,'from sector_workspace.pcp_import_rows r join visible_batches','from public.pcp_import_rows r join visible_batches');
 execute source;
end $patch$;
notify pgrst,'reload schema';
commit;
