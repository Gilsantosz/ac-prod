-- Já aplicada em produção em 01/12/2026 (schema_migrations, versão 20261201135815).
-- Trazida do PR #447 em 26/12/2026 só para o repositório refletir o banco.
-- No PR o arquivo se chamava 20261130040000; aqui usa a versão registrada no banco.
-- Conferida em 26/12/2026: as funções em produção correspondem a este SQL.
-- Não reaplicar em produção (se for executada de novo, ela não altera o corpo).
--
-- Encerramento administrativo mais rápido: as checagens, travas e o registro de
-- "antes" continuam peça a peça; as gravações que disparam gatilhos por instrução
-- (peça, decisão, evidência e auditoria) passam a ser feitas em bloco ao fim de
-- cada trecho. Medido em produção (transação desfeita): peça 21→8 ms, decisão
-- 15→5 ms e evidência 6→0,6 ms por peça.
-- Padrão das migrações desta função: lê o corpo atual, troca trechos exatos e
-- recusa se algum trecho não existir. O corpo original fica guardado para o rollback.

create table if not exists private.function_source_backup_v1 (
  name text primary key,
  definition text not null,
  saved_at timestamptz not null default now()
);
revoke all on private.function_source_backup_v1 from public, anon, authenticated;

create or replace function private.admin_completion_batched_source_v1(src text)
returns text language plpgsql immutable set search_path to 'pg_catalog' as $fn$
declare patched text := src;
  procedure_part text;
begin
 -- 1. Variáveis do bloco.
 patched := replace(patched,
  $a$DECLARE chunk_started timestamptz:=clock_timestamp();$a$,
  $b$DECLARE chunk_started timestamptz:=clock_timestamp(); flush_ids bigint[]:='{}'; flush_befores jsonb[]:='{}'; flush_pieces uuid[]:='{}';$b$);
 -- 2. "Antes" da decisão: guardado e gravado no fim do trecho.
 patched := replace(patched,
  $a$  UPDATE private.external_packaging_decisions SET apply_before_state=before_piece WHERE id=d.id;
$a$,
  $b$  flush_ids:=flush_ids||d.id; flush_befores:=flush_befores||before_piece; flush_pieces:=flush_pieces||p.id;
$b$);
 -- Peça repetida no mesmo trecho: grava o bloco antes e continua no próximo trecho.
 patched := replace(patched,
  $a$  snapshot:=d.match_context->'admin_state';
$a$,
  $b$  EXIT WHEN d.piece_id=ANY(flush_pieces);
  snapshot:=d.match_context->'admin_state';
$b$);
 -- 3. Evidência declarada: inserida em bloco.
 patched := replace(patched,
  $a$  -- Evidence is an explicit declaration, never a scan or inferred machine time.
  FOREACH step IN ARRAY d.route_prefix LOOP
   IF nullif(btrim(step),'') IS NOT NULL THEN
    INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven)
    VALUES(job.id,p.id,coalesce(public.normalize_route_step_code(step),lower(btrim(step))),false) ON CONFLICT DO NOTHING;
   END IF;
  END LOOP;
$a$,
  $b$  -- Evidence is an explicit declaration, never a scan or inferred machine time (written in the chunk flush).
$b$);
 -- 4. Gravação da peça, "depois" e auditoria: saem do laço.
 procedure_part := substring(patched from position($a$  UPDATE public.production_pieces SET completed_steps=d.route_prefix,current_stage='completed',$a$ in patched)
   for position($a$'collector_reading_created',false,'oee_time_inferred',false),true);
$a$ in patched) + length($a$'collector_reading_created',false,'oee_time_inferred',false),true);
$a$) - position($a$  UPDATE public.production_pieces SET completed_steps=d.route_prefix,current_stage='completed',$a$ in patched));
 if procedure_part is null or length(procedure_part) < 1500 or length(procedure_part) > 4000
   or position('admin_batch_completion.piece' in procedure_part) = 0 then
  raise exception 'SOURCE_DRIFT: bloco da peça não encontrado';
 end if;
 patched := replace(patched, procedure_part, '');
 -- 5. O laço cede antes, deixando tempo para gravar o bloco no mesmo trecho.
 patched := replace(patched,
  $a$EXIT WHEN clock_timestamp()-chunk_started >= coalesce(nullif(current_setting('leoflow.admin_chunk_seconds',true),'')::numeric,1)*interval '1 second';$a$,
  $b$EXIT WHEN clock_timestamp()-chunk_started >= coalesce(nullif(current_setting('leoflow.admin_chunk_seconds',true),'')::numeric,1)*interval '600 milliseconds';$b$);
 -- 6. Gravação em bloco, ainda com o contexto do encerramento ativo.
 patched := replace(patched,
  $a$ END LOOP;
 DELETE FROM private.external_packaging_context WHERE txid=txid_current();$a$,
  $b$ END LOOP;
 IF cardinality(flush_ids)>0 THEN
  UPDATE private.external_packaging_decisions x SET apply_before_state=f.before_state
   FROM unnest(flush_ids,flush_befores) f(id,before_state) WHERE x.id=f.id;
  INSERT INTO private.external_packaging_evidence(import_id,piece_id,step_code,proven)
  SELECT job.id,x.piece_id,coalesce(public.normalize_route_step_code(s.step),lower(btrim(s.step))),false
   FROM private.external_packaging_decisions x CROSS JOIN LATERAL unnest(x.route_prefix) WITH ORDINALITY s(step,n)
   WHERE x.id=ANY(flush_ids) AND nullif(btrim(s.step),'') IS NOT NULL ORDER BY x.piece_id,x.id,s.n ON CONFLICT DO NOTHING;
  UPDATE public.production_pieces piece SET completed_steps=x.route_prefix,current_stage='completed',
   packaging_status=CASE WHEN EXISTS(SELECT 1 FROM unnest(x.route_prefix) stage
     WHERE public.normalize_route_step_code(stage)='packaging') THEN 'packed' ELSE piece.packaging_status END,
   status=CASE WHEN lower(coalesce(piece.status,'')) IN('cancelled','canceled','replaced') THEN piece.status ELSE 'completed' END,
   is_blocked=false,rework_status='none',replacement_status=CASE WHEN piece.status='replaced' THEN piece.replacement_status ELSE 'none' END,updated_at=now()
   FROM private.external_packaging_decisions x WHERE x.id=ANY(flush_ids) AND piece.id=x.piece_id;
  FOR r IN SELECT piece.* FROM public.production_pieces piece JOIN private.admin_batch_completion_changes change
    ON change.resource_id=piece.id AND change.job_id=job.id AND change.relation_name='production_pieces'
   WHERE piece.id IN(SELECT x.piece_id FROM private.external_packaging_decisions x WHERE x.id=ANY(flush_ids))
    OR piece.id IN(SELECT replacement.original_piece_id FROM public.replacement_orders replacement JOIN private.external_packaging_decisions x
      ON x.piece_id IN(replacement.original_piece_id,replacement.replacement_piece_id) WHERE x.id=ANY(flush_ids)
     UNION SELECT replacement.replacement_piece_id FROM public.replacement_orders replacement JOIN private.external_packaging_decisions x
      ON x.piece_id IN(replacement.original_piece_id,replacement.replacement_piece_id) WHERE x.id=ANY(flush_ids)) LOOP
   UPDATE private.admin_batch_completion_changes SET after_state=to_jsonb(r),changed_by=actor_id,changed_at=now()
    WHERE job_id=job.id AND relation_name='production_pieces' AND resource_id=r.id;
   current_state:=private.admin_batch_piece_state(r.id);
   FOREACH step IN ARRAY ARRAY['replacement_orders','rework_orders','quality_nonconformities','quality_actions'] LOOP
    FOR after_row IN SELECT value FROM jsonb_array_elements(current_state->step) LOOP
     UPDATE private.admin_batch_completion_changes SET after_state=after_row,changed_by=actor_id,changed_at=now() WHERE job_id=job.id AND relation_name=step AND resource_id=(after_row->>'id')::uuid;
    END LOOP;
   END LOOP;
  END LOOP;
  UPDATE private.external_packaging_decisions x SET processed=true,after_state=to_jsonb(piece),processed_at=now(),
   result=CASE WHEN x.match_context->>'admin_metric_eligible'='true' THEN 'externally_completed' ELSE 'admin_closed' END
   FROM public.production_pieces piece WHERE x.id=ANY(flush_ids) AND piece.id=x.piece_id;
  INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
  SELECT actor_id,'admin_batch_completion.piece','production_pieces',x.piece_id::text,
   jsonb_build_object('job_id',job.id,'source_kind','admin_confirmation','reason',job.admin_reason,'before',x.apply_before_state,'after',x.after_state,
    'collector_reading_created',false,'oee_time_inferred',false),true
   FROM private.external_packaging_decisions x WHERE x.id=ANY(flush_ids) ORDER BY x.piece_id,x.id;
 END IF;
 DELETE FROM private.external_packaging_context WHERE txid=txid_current();$b$);
 if position('flush_ids bigint[]' in patched)=0 or position('flush_ids:=flush_ids||d.id' in patched)=0 or position('EXIT WHEN d.piece_id=ANY(flush_pieces)' in patched)=0
   or position('(written in the chunk flush)' in patched)=0 or position('IF cardinality(flush_ids)>0 THEN' in patched)=0
   or position($x$interval '600 milliseconds'$x$ in patched)=0 or position('UPDATE public.production_pieces SET completed_steps=d.route_prefix' in patched)>0
   or (length(patched)-length(src)) not between 200 and 2500 then
  raise exception 'SOURCE_DRIFT: admin_batch_completion_apply não corresponde ao corpo esperado';
 end if;
 return patched;
end $fn$;
revoke all on function private.admin_completion_batched_source_v1(text) from public, anon, authenticated;

do $patch$
declare src text := pg_get_functiondef('private.admin_batch_completion_apply(uuid)'::regprocedure);
begin
 if position('flush_ids bigint[]' in src) > 0 then return; end if; -- já aplicada
 insert into private.function_source_backup_v1(name, definition) values ('private.admin_batch_completion_apply(uuid)', src)
  on conflict (name) do update set definition = excluded.definition, saved_at = now();
 execute private.admin_completion_batched_source_v1(src);
end $patch$;
