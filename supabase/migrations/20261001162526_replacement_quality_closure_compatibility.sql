-- Patch only the linked-NC closure statement; preserve the deployed RPC's
-- authorization, collection, accounting and audit implementation.
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
do $patch$
declare original text; revised text; target regprocedure;
begin
  -- Clean history defines the original endpoint; deployed installations may wrap
  -- an implementation with a separate authorization endpoint. Patch only the body
  -- that exists and preserve its owner, ACL and all other statements.
  target := coalesce(to_regprocedure('public.complete_piece_replacement_impl(uuid,jsonb)'),
                     to_regprocedure('public.complete_piece_replacement(uuid,jsonb)'));
  if target is null then raise exception 'REPLACEMENT_CLOSURE_FUNCTION_MISSING'; end if;
  original := pg_get_functiondef(target);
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
  if revised=original then
    revised := regexp_replace(original,
      'update public\.quality_nonconformities[[:space:]]+set status = ''closed'',[[:space:]]+closed_at = coalesce\(closed_at, now\(\)\),[[:space:]]+closed_by = coalesce\(closed_by, v_user_id\),[[:space:]]+updated_at = now\(\)[[:space:]]+where related_replacement_id = p_order_id[[:space:]]+and status <> ''closed'';',
      $legacy$update public.quality_nonconformities nc
      set status = 'closed',
          closed_at = coalesce(nc.closed_at, now()),
          closed_by = coalesce(nc.closed_by, v_user_id), updated_at = now(),
          notes = concat_ws(E'\n', nullif(btrim(nc.notes), ''),
            format('Reposição %s concluída em %s por %s; peça substituta %s.%s',
              p_order_id, now(), v_user_id, v_order.replacement_piece_id,
              case when nullif(btrim(p_payload->>'notes'),'') is null then ''
                   else ' Resultado informado: ' || btrim(p_payload->>'notes') end))
      where nc.related_replacement_id = p_order_id and nc.status <> 'closed'
        and not exists (select 1 from public.quality_actions a
          where a.nonconformity_id=nc.id and a.status<>'cancelled'
            and (a.status<>'verified' or not coalesce(a.efficacy_verified,false)));$legacy$);
  end if;
  if revised=original then raise exception 'REPLACEMENT_CLOSURE_BASELINE_CHANGED'; end if;
  execute revised;
end;
$patch$;
notify pgrst, 'reload schema';
commit;
