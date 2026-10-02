-- Patch only the linked-NC closure statement; preserve the deployed RPC's
-- authorization, collection, accounting and audit implementation.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
do $patch$
declare original text; revised text;
begin
  original := pg_get_functiondef('public.complete_piece_replacement_impl(uuid,jsonb)'::regprocedure);
  revised := regexp_replace(original,
    'UPDATE public\.quality_nonconformities SET status=''closed'',closed_at=now\(\),closed_by=v_user_id WHERE related_replacement_id=p_order_id AND status!=''closed'';',
    $replacement$UPDATE public.quality_nonconformities nc
    SET status='closed', closed_at=now(), closed_by=v_user_id,
        notes=concat_ws(E'\n', nullif(btrim(nc.notes),''),
          format('Reposição %s concluída em %s por %s; peça substituta %s.%s',
            p_order_id, now(), v_user_id, v_order.replacement_piece_id,
            CASE WHEN nullif(btrim(p_payload->>'notes'),'') IS NULL THEN ''
                 ELSE ' Resultado informado: ' || btrim(p_payload->>'notes') END))
    WHERE nc.related_replacement_id=p_order_id AND nc.status!='closed'
      AND NOT EXISTS (SELECT 1 FROM public.quality_actions a
        WHERE a.nonconformity_id=nc.id AND a.status<>'cancelled'
          AND (a.status<>'verified' OR NOT coalesce(a.efficacy_verified,false)));$replacement$);
  if revised=original then raise exception 'REPLACEMENT_CLOSURE_BASELINE_CHANGED'; end if;
  execute revised;
end;
$patch$;
notify pgrst, 'reload schema';
commit;
