-- Desfaz 20261201030000: remove a rotina diária e a função de limpeza.
-- Prévias já apagadas não voltam (cada exclusão está registrada em
-- system_audit_logs com action='external_packaging.superseded_preview_purged').
do $cron$
begin
 if exists(select 1 from pg_extension where extname='pg_cron') then
  perform cron.unschedule(jobid) from cron.job where jobname='leoflow-purge-superseded-csv-previews-v1';
 end if;
end $cron$;
drop function if exists private.purge_superseded_csv_previews_v1(interval, integer);
