-- 1) Administrative batch closure runs in the background (no open screen needed).
-- 2) An official missing list that names pieces closed only administratively
--    reopens those pieces (and an administratively closed batch) instead of
--    blocking the file as a conflict. A new administrative closure closes it again.
-- 3) Drawing/PCP reads: indexes for module and barcode lookups and a cache for
--    the PCP history image status.

-- Backup of every function this migration replaces, for the rollback file.
insert into private.function_definition_backups_v1(name, migration, definition)
select p.oid::regprocedure::text, '20261114040000', pg_get_functiondef(p.oid)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname, p.proname) in (('private','external_packaging_plan'),('private','external_packaging_apply'),
  ('private','admin_batch_completion_apply'),('private','admin_batch_completion_fields_guard'),
  ('public','enforce_replacement_approval_permission'),('public','apply_admin_batch_completion_chunk_v1'),
  ('public','get_pcp_history_image_status'))
on conflict do nothing;

alter table private.admin_batch_completion_context drop constraint if exists admin_batch_completion_context_action_check;
alter table private.admin_batch_completion_context add constraint admin_batch_completion_context_action_check
  check (action = any (array['confirm','apply','final','reopen']));

-- A piece is reopenable only when its packing came exclusively from an
-- administrative closure: no approved packaging reading and no packaging
-- evidence from any other source, and the piece still holds the closure state.
create or replace function private.admin_reopen_eligible_v1(p_piece_id uuid, p_batch_id uuid)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
 select jsonb_build_object('job_id',c.job_id,'before_status',c.before_state->>'status')
 from private.admin_batch_completion_changes c
 join private.external_packaging_imports j on j.id=c.job_id and j.batch_id=p_batch_id and j.source_kind='admin_confirmation'
 join public.production_pieces p on p.id=c.resource_id and p.pcp_import_batch_id=p_batch_id
 where c.relation_name='production_pieces' and c.resource_id=p_piece_id
   and c.after_state->>'packaging_status'='packed' and c.before_state->>'packaging_status' is distinct from 'packed'
   and p.packaging_status is not distinct from c.after_state->>'packaging_status'
   and p.status is not distinct from c.after_state->>'status'
   and not exists(select 1 from sector_workspace.production_stage_readings r where r.piece_id=p_piece_id
     and r.status='approved' and public.normalize_route_step_code(r.step_name)='packaging')
   and not exists(select 1 from private.external_packaging_evidence e join private.external_packaging_imports ei on ei.id=e.import_id
     where e.piece_id=p_piece_id and e.step_code='packaging' and ei.source_kind<>'admin_confirmation')
 order by c.changed_at desc nulls last limit 1
$$;

create or replace function private.admin_closed_parent_v1(p_relation text, p_id uuid)
returns boolean language sql stable security definer set search_path to 'pg_catalog' as $$
 select exists(select 1 from private.admin_batch_completion_changes c
   join private.external_packaging_imports j on j.id=c.job_id and j.source_kind='admin_confirmation' and j.state='completed'
   where c.relation_name=p_relation and c.resource_id=p_id
     and c.after_state->>'status'='closed' and c.before_state->>'status' is distinct from 'closed')
$$;

-- Batch-level reopen, once, at the start of the first chunk of an official list
-- that names administratively closed pieces as missing.
create or replace function private.admin_reopen_batch_for_import_v1(p_import_id uuid)
returns void language plpgsql security definer set search_path to 'pg_catalog' as $$
declare imp private.external_packaging_imports; job private.external_packaging_imports; b public.promob_import_batches; actor uuid:=private.file_job_actor_v1(); r record;
begin
 select * into imp from private.external_packaging_imports where id=p_import_id and source_kind<>'admin_confirmation';
 if not found or actor is null then return; end if;
 if not exists(select 1 from private.external_packaging_decisions where import_id=imp.id and not processed
   and action='missing' and match_context ? 'admin_reopen') then return; end if;
 select * into b from public.promob_import_batches where id=imp.batch_id for update;
 if b.production_closed_at is null then return; end if;
 select * into job from private.external_packaging_imports where batch_id=imp.batch_id and source_kind='admin_confirmation'
  and state='completed' order by completed_at desc nulls last limit 1 for update;
 if not found then raise exception 'Lote encerrado sem encerramento administrativo auditado; reabertura automática indisponível.' using errcode='55000'; end if;
 insert into private.admin_batch_completion_context values(txid_current(),actor,imp.batch_id,job.id,'reopen')
  on conflict (txid) do update set actor_id=excluded.actor_id,batch_id=excluded.batch_id,job_id=excluded.job_id,action='reopen';
 update public.promob_import_batches set production_closed_at=null,production_closed_by=null,production_closed_reason=null,
  production_closure_pending=false where id=b.id;
 for r in select l.id, c.before_state s from public.production_lots l join private.admin_batch_completion_changes c
   on c.job_id=job.id and c.relation_name='production_lots' and c.resource_id=l.id
   where l.pcp_import_batch_id=imp.batch_id and l.status='closed' and c.after_state->>'status'='closed' order by l.id for update of l loop
  update public.production_lots set status=r.s->>'status',current_stage=r.s->>'current_stage',
   actual_end=(r.s->>'actual_end')::timestamptz,pending_quantity=(r.s->>'pending_quantity')::numeric,
   progress_percent=(r.s->>'progress_percent')::numeric,updated_at=now() where id=r.id;
 end loop;
 for r in select o.id, c.before_state s from public.production_orders o join private.admin_batch_completion_changes c
   on c.job_id=job.id and c.relation_name='production_orders' and c.resource_id=o.id
   where o.status='closed' and c.after_state->>'status'='closed' order by o.id for update of o loop
  update public.production_orders set status=r.s->>'status',updated_at=now() where id=r.id;
 end loop;
 update private.external_packaging_imports set state='stopped',is_active=false,summary=summary||jsonb_build_object(
   'can_apply',false,'can_resume',false,'reopened_at',now(),'reopened_by',actor,'reopened_by_import',imp.id,
   'errors',jsonb_build_array('Lote reaberto pela lista oficial de faltantes '||imp.file_name||'. Faça um novo encerramento quando concluir.'))
  where id=job.id;
 insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 values(actor,'admin_batch_completion.reopened','promob_import_batches',imp.batch_id::text,
  jsonb_build_object('job_id',job.id,'import_id',imp.id,'file_name',imp.file_name,'file_hash',imp.file_hash,
   'origin','official_missing_packaging_list','collector_reading_created',false),true);
end $$;

-- Piece-level reopen: undo exactly what the administrative closure did to this
-- piece (evidence, replacement completion, piece status), with an audit row.
create or replace function private.admin_reopen_piece_v1(p_import_id uuid, p_piece_id uuid)
returns void language plpgsql security definer set search_path to 'pg_catalog' as $$
declare imp private.external_packaging_imports; actor uuid:=private.file_job_actor_v1(); eligible jsonb; c record; r record; before_piece jsonb; after_piece jsonb;
begin
 select * into imp from private.external_packaging_imports where id=p_import_id and source_kind<>'admin_confirmation';
 if not found or actor is null then raise exception 'Conciliação não localizada para reabertura.' using errcode='42501'; end if;
 eligible:=private.admin_reopen_eligible_v1(p_piece_id,imp.batch_id);
 if eligible is null then
  raise exception 'A peça deixou de estar encerrada apenas administrativamente; recalcule a prévia.' using errcode='40001'; end if;
 insert into private.admin_batch_completion_context values(txid_current(),actor,imp.batch_id,(eligible->>'job_id')::uuid,'reopen')
  on conflict (txid) do nothing;
 select ch.before_state into c from private.admin_batch_completion_changes ch where ch.job_id=(eligible->>'job_id')::uuid
  and ch.relation_name='production_pieces' and ch.resource_id=p_piece_id;
 select to_jsonb(p) into before_piece from public.production_pieces p where id=p_piece_id for update;
 delete from private.external_packaging_evidence e using private.external_packaging_imports j
  where e.import_id=j.id and j.batch_id=imp.batch_id and j.source_kind='admin_confirmation' and e.piece_id=p_piece_id;
 for r in select ro.id, ch.before_state s from private.admin_batch_completion_changes ch
   join private.external_packaging_imports j on j.id=ch.job_id and j.batch_id=imp.batch_id and j.source_kind='admin_confirmation'
   join public.replacement_orders ro on ro.id=ch.resource_id
   where ch.relation_name='replacement_orders' and (ro.original_piece_id=p_piece_id or ro.replacement_piece_id=p_piece_id)
     and ro.status='completed' and ch.after_state->>'status'='completed'
     and ch.before_state->>'status' not in('completed','cancelled','Finalizada','Cancelada')
   order by ro.id for update of ro loop
  update public.replacement_orders set status=r.s->>'status',completed_at=null,updated_at=now(),
   notes=concat_ws(E'\n',nullif(notes,''),'Reaberta pela lista oficial '||imp.file_name||' | conciliação '||imp.id::text)
   where id=r.id;
 end loop;
 -- completed_steps is recomputed by the audited route trigger from real readings
 -- and the evidence that remains (non-administrative).
 update public.production_pieces set status=c.before_state->>'status',packaging_status=c.before_state->>'packaging_status',
  replacement_status=c.before_state->>'replacement_status',completed_steps='{}',updated_at=now() where id=p_piece_id;
 select to_jsonb(p) into after_piece from public.production_pieces p where id=p_piece_id;
 insert into public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 values(actor,'admin_batch_completion.piece_reopened','production_pieces',p_piece_id::text,
  jsonb_build_object('job_id',eligible->>'job_id','import_id',imp.id,'file_name',imp.file_name,'before',before_piece,'after',after_piece,
   'origin','official_missing_packaging_list','collector_reading_created',false),true);
end $$;

-- Allow only the audited reopen transition to clear the closure fields.
create or replace function private.admin_batch_completion_fields_guard()
 returns trigger language plpgsql security definer set search_path to 'pg_catalog' as $function$
DECLARE ctx private.admin_batch_completion_context; job private.external_packaging_imports;
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.production_closed_at IS NULL AND NEW.production_closed_by IS NULL AND NEW.production_closed_reason IS NULL
    AND NOT NEW.production_closure_pending THEN RETURN NEW; END IF;
 ELSE
  IF (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason,NEW.production_closure_pending)
   IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason,OLD.production_closure_pending) THEN RETURN NEW; END IF;
  IF OLD.production_closed_at IS NOT NULL AND NEW.production_closed_at IS NULL AND NEW.production_closed_by IS NULL
    AND NEW.production_closed_reason IS NULL AND NOT NEW.production_closure_pending
    AND EXISTS(SELECT 1 FROM private.admin_batch_completion_context c
      JOIN private.external_packaging_imports j ON j.id=c.job_id AND j.batch_id=NEW.id AND j.source_kind='admin_confirmation' AND j.state='completed'
      WHERE c.txid=txid_current() AND c.batch_id=NEW.id AND c.action='reopen' AND c.actor_id=private.file_job_actor_v1())
    AND EXISTS(SELECT 1 FROM private.external_packaging_context e WHERE e.txid=txid_current() AND e.batch_id=NEW.id
      AND e.actor_id=private.file_job_actor_v1()) THEN RETURN NEW; END IF;
 END IF;
 SELECT * INTO ctx FROM private.admin_batch_completion_context WHERE txid=txid_current() AND actor_id=auth.uid() AND batch_id=NEW.id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Use o encerramento administrativo auditado.' USING errcode='42501'; END IF;
 PERFORM private.admin_batch_completion_authorize(NEW.id);
 SELECT * INTO job FROM private.external_packaging_imports WHERE id=ctx.job_id AND batch_id=NEW.id AND source_kind='admin_confirmation';
 IF ctx.action='confirm' AND job.state='applying' AND NEW.production_closure_pending
   AND (NEW.production_closed_at,NEW.production_closed_by,NEW.production_closed_reason)
    IS NOT DISTINCT FROM (OLD.production_closed_at,OLD.production_closed_by,OLD.production_closed_reason) THEN RETURN NEW; END IF;
 IF ctx.action='final' AND job.state='completed' AND NEW.production_closed_at IS NOT NULL AND OLD.production_closed_at IS NULL
   AND NEW.production_closed_by=auth.uid() AND NEW.production_closed_reason=job.admin_reason AND NOT NEW.production_closure_pending
   AND coalesce(NEW.pending_parts,0)=0
   AND NOT EXISTS(SELECT 1 FROM private.external_packaging_decisions WHERE import_id=job.id AND NOT processed) THEN RETURN NEW; END IF;
 RAISE EXCEPTION 'Transição de encerramento administrativo inválida.' USING errcode='42501';
END $function$;

-- Replacement orders: add the audited reopen branch (completed -> its state before the closure).
create or replace function public.enforce_replacement_approval_permission()
 returns trigger language plpgsql set search_path to 'pg_catalog', 'public', 'extensions', 'pg_temp' as $function$
BEGIN
  IF auth.role() = 'service_role' OR public.can_manage_replacement_actions() THEN
    RETURN NEW;
  END IF;

  IF private.file_job_actor_v1() IS NOT NULL
     AND current_user = (SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid = 'public.collect_replacement_stage_v2(text,text,uuid,text,timestamptz,jsonb)'::regprocedure)
     AND (OLD.status IN ('released', 'in_production') OR (OLD.status = 'completed' AND NEW.status = 'completed'))
     AND NEW.status IN ('in_production', 'completed')
     AND (to_jsonb(OLD) - ARRAY['status', 'updated_at', 'completed_at']) = (to_jsonb(NEW) - ARRAY['status', 'updated_at', 'completed_at'])
     AND EXISTS (
       SELECT 1 FROM sector_workspace.production_pieces piece
       JOIN sector_workspace.production_stage_readings reading ON reading.piece_id = piece.id
       WHERE piece.id = NEW.replacement_piece_id
         AND piece.original_piece_id = NEW.original_piece_id
         AND piece.is_replacement IS TRUE
         AND ((NEW.status = 'in_production' AND piece.status IN ('in_progress', 'in_production')) OR (NEW.status = 'completed' AND piece.status = 'completed'))
         AND reading.user_id = private.file_job_actor_v1()
         AND reading.status = 'approved'
         AND reading.event_type = 'replacement_approval'
         AND reading.step_name = ANY(piece.completed_steps)
         AND reading.created_at >= transaction_timestamp()
     ) THEN
    RETURN NEW;
  END IF;

  IF private.file_job_actor_v1() IS NOT NULL
    AND current_user=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='private.external_packaging_apply(uuid)'::regprocedure)
    AND NEW.status='completed' AND OLD.status NOT IN('completed','cancelled','Finalizada','Cancelada')
    AND (to_jsonb(OLD)-ARRAY['status','updated_at','completed_at','notes'])=(to_jsonb(NEW)-ARRAY['status','updated_at','completed_at','notes'])
    AND EXISTS(
     SELECT 1 FROM private.external_packaging_context c
     JOIN private.external_packaging_imports i ON i.batch_id=c.batch_id AND i.state='applying'
     JOIN private.external_packaging_decisions d ON d.import_id=i.id AND d.action='complete' AND NOT d.processed
     WHERE c.txid=txid_current() AND c.actor_id=private.file_job_actor_v1()
      AND d.match_context->'replacement_completion'->'orders' @> jsonb_build_array(jsonb_build_object(
       'id',OLD.id,'status',OLD.status,'original_piece_id',OLD.original_piece_id,'replacement_piece_id',OLD.replacement_piece_id))
      AND NOT EXISTS(SELECT 1 FROM unnest(d.route_prefix) stage
       WHERE NOT EXISTS(SELECT 1 FROM private.external_packaging_evidence e
        WHERE e.import_id=i.id AND e.piece_id=d.piece_id AND e.step_code=public.normalize_route_step_code(stage)))
    ) THEN RETURN NEW;END IF;

  -- Audited reopen by an official missing list: only back to the exact state
  -- recorded before the administrative closure completed this order.
  IF private.file_job_actor_v1() IS NOT NULL
    AND current_user=(SELECT pg_get_userbyid(proowner) FROM pg_proc WHERE oid='private.admin_reopen_piece_v1(uuid,uuid)'::regprocedure)
    AND OLD.status='completed' AND NEW.status IS DISTINCT FROM 'completed' AND NEW.completed_at IS NULL
    AND (to_jsonb(OLD)-ARRAY['status','updated_at','completed_at','notes'])=(to_jsonb(NEW)-ARRAY['status','updated_at','completed_at','notes'])
    AND EXISTS(SELECT 1 FROM private.admin_batch_completion_context c
      JOIN private.external_packaging_context e ON e.txid=c.txid AND e.batch_id=c.batch_id AND e.actor_id=c.actor_id
      JOIN private.admin_batch_completion_changes ch ON ch.relation_name='replacement_orders' AND ch.resource_id=OLD.id
      JOIN private.external_packaging_imports j ON j.id=ch.job_id AND j.batch_id=c.batch_id AND j.source_kind='admin_confirmation'
      WHERE c.txid=txid_current() AND c.action='reopen' AND c.actor_id=private.file_job_actor_v1()
        AND ch.after_state->>'status'='completed' AND ch.before_state->>'status'=NEW.status)
  THEN RETURN NEW; END IF;

  RAISE EXCEPTION 'REPLACEMENT_APPROVAL_PERMISSION_REQUIRED' USING ERRCODE = '42501';
END;
$function$;

-- Preview: a missing piece packed only by an administrative closure is not a
-- conflict; it is flagged for audited reopen. Parents closed by that closure do
-- not block a list that has missing pieces.
do $patch$
declare src text; patched text;
begin
 src:=pg_get_functiondef('private.external_packaging_plan(uuid,bytea,jsonb)'::regprocedure);
 patched:=src;
 patched:=replace(patched,
  $a$    when d.action='missing' and (p.before_state->>'packaging_status'='packed'$a$,
  $b$    when d.action='missing' and private.admin_reopen_eligible_v1(p.piece_id,p_batch_id) is null and (p.before_state->>'packaging_status'='packed'$b$);
 patched:=replace(patched,
  $a$l.status in('cancelled','shipped','closed','blocked_for_shipping','blocked')) then 'Lote bloqueado$a$,
  $b$l.status in('cancelled','shipped','closed','blocked_for_shipping','blocked') and not (l.status='closed' and exists(select 1 from pg_temp.external_packaging_allocations) and private.admin_closed_parent_v1('production_lots',l.id))) then 'Lote bloqueado$b$);
 patched:=replace(patched,
  $a$o.status in('cancelled','closed','shipped','blocked')) then 'Pedido bloqueado$a$,
  $b$o.status in('cancelled','closed','shipped','blocked') and not (o.status='closed' and exists(select 1 from pg_temp.external_packaging_allocations) and private.admin_closed_parent_v1('production_orders',o.id))) then 'Pedido bloqueado$b$);
 patched:=replace(patched,
  $a$private.external_packaging_replacement_snapshot(root_piece_id,piece_id)) else '{}'::jsonb end match_context,$a$,
  $b$private.external_packaging_replacement_snapshot(root_piece_id,piece_id)) else '{}'::jsonb end
   || case when action='missing' and conflict_reason is null then coalesce((select jsonb_build_object('admin_reopen',x.v) from (select private.admin_reopen_eligible_v1(piece_id,p_batch_id) v) x where x.v is not null),'{}'::jsonb) else '{}'::jsonb end match_context,$b$);
 patched:=replace(patched,
  $a$'matching_rule_version','official_lot_order_v1',$a$,
  $b$'matching_rule_version','official_lot_order_v1','admin_reopen_count',count(*) filter(where e->'match_context' ? 'admin_reopen'),$b$);
 if position('admin_reopen_eligible_v1(p.piece_id,p_batch_id) is null' in patched)=0
   or position($x$admin_closed_parent_v1('production_lots'$x$ in patched)=0
   or position($x$admin_closed_parent_v1('production_orders'$x$ in patched)=0
   or position($x$jsonb_build_object('admin_reopen',x.v)$x$ in patched)=0
   or position($x$'admin_reopen_count'$x$ in patched)=0 then raise exception 'external_packaging_plan patch did not apply'; end if;
 execute patched;

 src:=pg_get_functiondef('private.external_packaging_apply(uuid)'::regprocedure);
 patched:=replace(src,
  $a$ insert into private.external_packaging_context values(txid_current(),private.file_job_actor_v1(),i.batch_id);
 for d in select$a$,
  $b$ insert into private.external_packaging_context values(txid_current(),private.file_job_actor_v1(),i.batch_id);
 perform private.admin_reopen_batch_for_import_v1(i.id);
 for d in select$b$);
 patched:=replace(patched,
  $a$  update private.external_packaging_decisions set apply_before_state=to_jsonb(p) where id=d.id;
  if d.action='missing' then$a$,
  $b$  if d.action='missing' and d.match_context ? 'admin_reopen' then
   perform private.admin_reopen_piece_v1(i.id,p.id);
   select * into p from public.production_pieces where id=d.piece_id;
  end if;
  update private.external_packaging_decisions set apply_before_state=to_jsonb(p) where id=d.id;
  if d.action='missing' then$b$);
 patched:=replace(patched,
  $a$ delete from private.external_packaging_context where txid=txid_current();$a$,
  $b$ delete from private.external_packaging_context where txid=txid_current();
 delete from private.admin_batch_completion_context where txid=txid_current() and action='reopen';$b$);
 if (length(patched)-length(src))<300 or position('admin_reopen_piece_v1' in patched)=0 or position('admin_reopen_batch_for_import_v1' in patched)=0
   or position($x$action='reopen';$x$ in patched)=0 then raise exception 'external_packaging_apply patch did not apply'; end if;
 execute patched;

 -- Bigger server chunks when the background worker asks for them; the screen keeps 1s chunks.
 src:=pg_get_functiondef('private.admin_batch_completion_apply(uuid)'::regprocedure);
 patched:=replace(src,$a$ORDER BY piece_id,id LIMIT 25 FOR UPDATE LOOP$a$,$b$ORDER BY piece_id,id LIMIT 400 FOR UPDATE LOOP$b$);
 patched:=replace(patched,$a$EXIT WHEN clock_timestamp()-chunk_started >= interval '1 second';$a$,
  $b$EXIT WHEN clock_timestamp()-chunk_started >= coalesce(nullif(current_setting('leoflow.admin_chunk_seconds',true),'')::numeric,1)*interval '1 second';$b$);
 if position('leoflow.admin_chunk_seconds' in patched)=0 or position('LIMIT 400' in patched)=0 then
  raise exception 'admin_batch_completion_apply patch did not apply'; end if;
 execute patched;
end $patch$;

-- Background worker: continues every confirmed closure on the server, as the
-- administrator who confirmed it, until it completes, is stopped or fails.
create or replace function private.run_admin_batch_completion_worker_v1(p_budget_seconds integer default 20)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; started timestamptz:=clock_timestamp(); r jsonb; runs integer:=0; actor uuid; err text; code text;
begin
 if not pg_try_advisory_xact_lock(hashtextextended('admin_batch_completion_worker_v1',0)) then return jsonb_build_object('state','busy'); end if;
 select * into job from private.external_packaging_imports where source_kind='admin_confirmation' and state='applying'
  and coalesce((summary->>'worker_retry_at')::timestamptz,'-infinity'::timestamptz)<=now()
  order by created_at limit 1;
 if not found then return jsonb_build_object('state','idle'); end if;
 actor:=coalesce(nullif(job.summary->>'last_applied_by','')::uuid,job.created_by);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',actor,'role','authenticated')::text,true);
 perform set_config('request.jwt.claim.sub',actor::text,true);
 perform set_config('request.jwt.claim.role','authenticated',true);
 perform set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||job.sector_id::text)::text,true);
 perform set_config('leoflow.admin_chunk_seconds','5',true);
 loop
  exit when clock_timestamp()-started >= make_interval(secs=>p_budget_seconds);
  if not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0)) then exit; end if;
  begin
   r:=private.admin_batch_completion_apply(job.id);
  exception when others then
   get stacked diagnostics err=message_text, code=returned_sqlstate;
   update private.external_packaging_imports set summary=summary||jsonb_build_object('worker_error',err,'worker_error_code',code,
     'worker_retry_at',now()+interval '60 seconds') where id=job.id;
   return jsonb_build_object('state','error','job_id',job.id,'error',err,'code',code,'runs',runs);
  end;
  runs:=runs+1;
  exit when r->>'state' is distinct from 'applying';
 end loop;
 update private.external_packaging_imports set summary=summary-array['worker_error','worker_error_code','worker_retry_at']
  where id=job.id and summary ? 'worker_error';
 return jsonb_build_object('state','ran','job_id',job.id,'runs',runs,'processed',r->>'processed','job_state',r->>'state');
end $$;
revoke all on function private.run_admin_batch_completion_worker_v1(integer) from public, anon, authenticated;

-- The screen no longer waits behind the worker: when the batch is being
-- processed in the background, it receives the saved progress immediately.
create or replace function public.apply_admin_batch_completion_chunk_v1(p_job_id uuid)
returns jsonb language plpgsql security definer set search_path to 'pg_catalog' as $$
declare job private.external_packaging_imports; selected uuid;
begin
 select * into job from private.external_packaging_imports where id=p_job_id and source_kind='admin_confirmation';
 if not found then raise exception 'Encerramento administrativo não localizado.' using errcode='P0002'; end if;
 selected:=private.admin_batch_completion_authorize(job.batch_id);
 if selected<>job.sector_id then raise exception 'Selecione o setor original do encerramento.' using errcode='42501'; end if;
 if job.state='applying' and not pg_try_advisory_xact_lock(hashtextextended('external_packaging/'||job.batch_id::text,0)) then
  return private.admin_batch_completion_summary(job.id)||jsonb_build_object('background',true);
 end if;
 return private.admin_batch_completion_apply(p_job_id);
end $$;
revoke all on function public.apply_admin_batch_completion_chunk_v1(uuid) from public, anon;
grant execute on function public.apply_admin_batch_completion_chunk_v1(uuid) to authenticated;

select cron.unschedule(jobid) from cron.job where jobname='admin-batch-completion-worker-v1';
select cron.schedule('admin-batch-completion-worker-v1','2 seconds',
 $$SET statement_timeout='40s'; SELECT private.run_admin_batch_completion_worker_v1(20);$$);

-- Drawing / module / barcode lookups on PCP rows: the per-row workspace policy
-- is evaluated only on rows the index already narrowed down.
create index if not exists idx_pcp_import_rows_module_v1 on public.pcp_import_rows (batch_id, (raw_cells->>28), (raw_cells->>31));
create index if not exists idx_pcp_import_rows_barcode_normalized_v1 on public.pcp_import_rows (barcode_normalized);
create index if not exists idx_pcp_import_rows_barcode_raw_v1 on public.pcp_import_rows (barcode_raw);

-- PCP history image status: same per-user/sector result, cached until the PCP
-- rows or images of those batches change (statement triggers bump the revision).
create table if not exists private.pcp_history_image_status_cache_v1(
 cache_key text primary key, token text not null, payload jsonb not null, created_at timestamptz not null default now());
create index if not exists idx_pcp_history_image_status_cache_created_v1 on private.pcp_history_image_status_cache_v1(created_at);
revoke all on private.pcp_history_image_status_cache_v1 from public, anon, authenticated;

do $copy$
declare src text;
begin
 src:=pg_get_functiondef('public.get_pcp_history_image_status(uuid[])'::regprocedure);
 src:=replace(src,'FUNCTION public.get_pcp_history_image_status(','FUNCTION private.pcp_history_image_status_compute_v1(');
 if position('private.pcp_history_image_status_compute_v1(' in src)=0 then raise exception 'image status copy failed'; end if;
 execute src;
end $copy$;
revoke all on function private.pcp_history_image_status_compute_v1(uuid[]) from public, anon;
grant execute on function private.pcp_history_image_status_compute_v1(uuid[]) to authenticated;

create or replace function private.pcp_history_image_status_cache_put_v1(p_key text, p_token text, p_payload jsonb)
returns void language sql security definer set search_path to 'pg_catalog' as $$
 insert into private.pcp_history_image_status_cache_v1(cache_key,token,payload,created_at) values(p_key,p_token,p_payload,now())
 on conflict (cache_key) do update set token=excluded.token,payload=excluded.payload,created_at=excluded.created_at;
 delete from private.pcp_history_image_status_cache_v1 where created_at<now()-interval '30 minutes';
$$;
create or replace function private.pcp_history_image_status_cache_get_v1(p_key text, p_token text)
returns jsonb language sql stable security definer set search_path to 'pg_catalog' as $$
 select payload from private.pcp_history_image_status_cache_v1 where cache_key=p_key and token=p_token and created_at>now()-interval '15 minutes'
$$;
create or replace function private.pcp_history_image_status_token_v1(p_batch_ids uuid[])
returns text language sql stable security definer set search_path to 'pg_catalog' as $$
 select private.dashboard_external_completion_revision_v1(p_batch_ids)
$$;
revoke all on function private.pcp_history_image_status_cache_put_v1(text,text,jsonb) from public, anon;
revoke all on function private.pcp_history_image_status_cache_get_v1(text,text) from public, anon;
revoke all on function private.pcp_history_image_status_token_v1(uuid[]) from public, anon;
grant execute on function private.pcp_history_image_status_cache_put_v1(text,text,jsonb) to authenticated;
grant execute on function private.pcp_history_image_status_cache_get_v1(text,text) to authenticated;
grant execute on function private.pcp_history_image_status_token_v1(uuid[]) to authenticated;

create or replace function public.get_pcp_history_image_status(p_batch_ids uuid[])
 returns table(batch_id uuid, referenced_images bigint, matched_images bigint, saved_images bigint, missing_images bigint, referenced_pieces bigint, pieces_with_images bigint, total_bytes bigint, last_uploaded_at timestamp with time zone)
 language plpgsql volatile set search_path to '' as $function$
declare k text; tok text; hit jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_permission('view_pcp') or public.has_permission('manage_pcp')
   or public.get_my_role() in ('admin','manager'),false) then
   raise exception 'Sem permissão para consultar o histórico do PCP.' using errcode='42501';
 end if;
 if p_batch_ids is null or cardinality(p_batch_ids)>100 or array_position(p_batch_ids,null) is not null then
   raise exception 'Selecione até 100 importações válidas.' using errcode='22023';
 end if;
 k:=md5(concat_ws('|',auth.uid()::text,coalesce(private.ws_requested_sector()::text,'-'),
   (select string_agg(x::text,',' order by x) from (select distinct unnest(p_batch_ids) x) s)));
 tok:=private.pcp_history_image_status_token_v1(p_batch_ids);
 hit:=private.pcp_history_image_status_cache_get_v1(k,tok);
 if hit is null then
   select coalesce(jsonb_agg(to_jsonb(s)),'[]'::jsonb) into hit from private.pcp_history_image_status_compute_v1(p_batch_ids) s;
   perform private.pcp_history_image_status_cache_put_v1(k,tok,hit);
 end if;
 return query select (e->>'batch_id')::uuid,(e->>'referenced_images')::bigint,(e->>'matched_images')::bigint,(e->>'saved_images')::bigint,
   (e->>'missing_images')::bigint,(e->>'referenced_pieces')::bigint,(e->>'pieces_with_images')::bigint,(e->>'total_bytes')::bigint,
   (e->>'last_uploaded_at')::timestamptz
  from jsonb_array_elements(hit) e;
end $function$;
revoke all on function public.get_pcp_history_image_status(uuid[]) from public, anon;
grant execute on function public.get_pcp_history_image_status(uuid[]) to authenticated;
