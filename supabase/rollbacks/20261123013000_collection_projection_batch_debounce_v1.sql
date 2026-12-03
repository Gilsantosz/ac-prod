-- Se 20261203161000_job_cadence_more_jobs_v1 estiver aplicada, reverta-a antes:
-- ela instala um gatilho em private.collection_batch_refresh_pending_v1 e
-- job_cadence_has_work_v1 consulta essa tabela.
do $guard$
begin
  if exists (select 1 from pg_trigger
              where tgrelid = to_regclass('private.collection_batch_refresh_pending_v1')
                and not tgisinternal) then
    raise exception 'Reverta antes 20261203161000_job_cadence_more_jobs_v1 (há gatilho em private.collection_batch_refresh_pending_v1).';
  end if;
end
$guard$;

-- Rollback: a projeção volta a recalcular o lote PCP inteiro em todo ciclo, o cron
-- de snapshots volta a 20 s e collection_stage_members_for_scope volta ao filtro
-- coalesce original.
do $projection$
declare
  v_identity regprocedure := 'private.process_collection_projection_batch_v3(text,jsonb)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
begin
  v_source := replace(v_source,
    'IF private.collection_batch_refresh_due_v1(v_item.pcp_import_batch_id) THEN PERFORM public.refresh_pcp_batch_progress(v_item.pcp_import_batch_id); END IF;',
    'PERFORM public.refresh_pcp_batch_progress(v_item.pcp_import_batch_id);');
  v_source := replace(v_source,
    'IF private.collection_batch_refresh_due_v1(v_item.pcp_import_batch_id) THEN PERFORM private.refresh_shared_collection_batch_snapshot(v_item.pcp_import_batch_id); END IF;',
    'PERFORM private.refresh_shared_collection_batch_snapshot(v_item.pcp_import_batch_id);');
  execute v_source;
end
$projection$;

do $members$
declare
  v_identity regprocedure := 'public.collection_stage_members_for_scope(uuid,uuid,text)'::regprocedure;
  v_source text := pg_get_functiondef(v_identity);
begin
  v_source := replace(v_source, '    AND ($1 IS NULL OR (
      (piece.pcp_import_batch_id=$1 OR (piece.pcp_import_batch_id IS NULL AND piece.lot_id=ANY(ARRAY(
        SELECT batch_lot.id FROM sector_workspace.production_lots batch_lot WHERE batch_lot.pcp_import_batch_id=$1))))
      AND lot.id=ANY(ARRAY(
        SELECT batch_lot.id FROM sector_workspace.production_lots batch_lot WHERE batch_lot.pcp_import_batch_id=$1
        UNION SELECT batch_piece.lot_id FROM sector_workspace.production_pieces batch_piece WHERE batch_piece.pcp_import_batch_id=$1))
      AND coalesce(piece.pcp_import_batch_id,lot.pcp_import_batch_id)=$1))',
    '    AND ($1 IS NULL OR coalesce(piece.pcp_import_batch_id,lot.pcp_import_batch_id)=$1)');
  execute v_source;
end
$members$;

select cron.alter_job(
  job_id := (select jobid from cron.job where jobname = 'refresh-stale-collection-snapshots-v1'),
  schedule := '20 seconds',
  command := $cmd$SET statement_timeout='15s'; SELECT private.refresh_stale_collection_batch_snapshots_v1(4);$cmd$
);

-- Recalcula o que ficou pendente antes de remover as tabelas.
select private.drain_collection_batch_refresh_pending_v1(20);
drop function if exists private.drain_collection_batch_refresh_pending_v1(integer);
drop function if exists private.collection_batch_refresh_due_v1(uuid);
drop table if exists private.collection_batch_refresh_pending_v1;
drop table if exists private.collection_batch_refresh_state_v1;
