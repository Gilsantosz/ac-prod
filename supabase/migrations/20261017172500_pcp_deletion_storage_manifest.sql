begin;
-- Bound DDL waits too: do not leave active production writers queued indefinitely.
set local lock_timeout = '2s';
set local statement_timeout = '30s';
-- SQL and object storage cannot share a transaction. Keep an immutable receipt
-- and exact object identities before cascading metadata, then use Storage API.
create table private.pcp_batch_deletions (
  batch_id uuid primary key,
  sector_id uuid not null,
  requested_by uuid not null,
  batch_label text,
  result jsonb not null,
  created_at timestamptz not null default now()
);
create table private.pcp_storage_cleanup_files (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references private.pcp_batch_deletions(batch_id),
  bucket_id text not null check(bucket_id in ('pcp-piece-images','productive-backups')),
  storage_path text not null,
  storage_object_id uuid not null,
  completed_at timestamptz,
  unique(bucket_id,storage_path)
);
create index pcp_cleanup_pending on private.pcp_storage_cleanup_files(batch_id,id) where completed_at is null;
revoke all on private.pcp_batch_deletions,private.pcp_storage_cleanup_files from public,anon,authenticated;

-- Transaction-local authority for defensive BEFORE DELETE triggers. No client
-- can populate this table. Successful calls remove the row; errors roll it back.
create table private.pcp_delete_call_scope (
 transaction_id bigint primary key,
 batch_id uuid not null,
 lot_ids uuid[] not null,
 piece_ids uuid[] not null,
 order_ids uuid[] not null
);
revoke all on private.pcp_delete_call_scope from public,anon,authenticated;
create function private.guard_pcp_auxiliary_delete() returns trigger
language plpgsql security definer set search_path=pg_catalog as $$
declare scope private.pcp_delete_call_scope%rowtype; row_data jsonb:=to_jsonb(old); value uuid;
begin
 select * into scope from private.pcp_delete_call_scope where transaction_id=txid_current();
 if not found then return old; end if;
 value:=nullif(row_data->>'piece_id','')::uuid;
 if value is not null and not(value=any(scope.piece_ids)) then raise exception 'Registro auxiliar fora do lote PCP.' using errcode='23514'; end if;
 value:=nullif(row_data->>'lot_id','')::uuid;
 if value is not null and not(value=any(scope.lot_ids)) then raise exception 'Registro auxiliar fora do lote PCP.' using errcode='23514'; end if;
 value:=nullif(row_data->>'production_order_id','')::uuid;
 if value is not null and not(value=any(scope.order_ids)) then raise exception 'Registro auxiliar fora do lote PCP.' using errcode='23514'; end if;
 value:=nullif(row_data->>'order_id','')::uuid;
 if value is not null and not(value=any(scope.order_ids)) then raise exception 'Registro auxiliar fora do lote PCP.' using errcode='23514'; end if;
 return old;
end; $$;
revoke all on function private.guard_pcp_auxiliary_delete() from public,anon,authenticated;
create trigger pcp_auxiliary_delete_guard before delete on public.quality_nonconformities for each row execute function private.guard_pcp_auxiliary_delete();
create trigger pcp_auxiliary_delete_guard before delete on public.occurrences for each row execute function private.guard_pcp_auxiliary_delete();
create trigger pcp_auxiliary_delete_guard before delete on public.production_events for each row execute function private.guard_pcp_auxiliary_delete();

create function private.require_pcp_delete_scope() returns uuid
language plpgsql stable security definer set search_path=pg_catalog as $$
declare selected uuid;
begin
 if auth.uid() is null or not exists(select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role in ('admin','manager')) then
  raise exception 'Somente administradores ou gestores ativos podem excluir/cancelar lotes PCP.' using errcode='42501';
 end if;
 selected:=private.ws_requested_sector();
 if selected is null then raise exception 'Selecione o setor antes de excluir o lote PCP.' using errcode='42501'; end if;
 return selected;
end; $$;
revoke all on function private.require_pcp_delete_scope() from public,anon,authenticated;

-- Keep the deployed history-preservation implementation, including its workspace
-- views and write guards. It is no longer remotely callable without our preflight.
do $$
begin
 if to_regprocedure('private.delete_pcp_batch_records_v1(uuid)') is not null then raise exception 'PCP deletion migration already installed'; end if;
 if (select md5(prosrc) from pg_proc where oid='public.delete_promob_import_batch(uuid)'::regprocedure) is distinct from 'dab2be13b853e96e78b79a1464822ac3' then
  raise exception 'Unexpected PCP deletion implementation; inspect before migrating';
 end if;
 alter function public.delete_promob_import_batch(uuid) rename to delete_pcp_batch_records_v1;
 alter function public.delete_pcp_batch_records_v1(uuid) set schema private;
end; $$;
revoke all on function private.delete_pcp_batch_records_v1(uuid) from public,anon,authenticated,service_role;

create function public.delete_promob_import_batch(p_batch_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog set lock_timeout='2s' as $$
declare
 selected uuid:=private.require_pcp_delete_scope(); batch public.promob_import_batches%rowtype;
 lots uuid[]; pieces uuid[]; orders uuid[]; objects jsonb; outcome jsonb; shared_count int:=0; candidate_path text;
begin
 if p_batch_id is null then raise exception 'ID da importação não pode ser nulo.'; end if;
 -- Retries after an uncertain response reuse the receipt, never another batch.
 select d.result into outcome from private.pcp_batch_deletions d where d.batch_id=p_batch_id and d.sector_id=selected;
 if found then return outcome; end if;
 select * into batch from sector_workspace.promob_import_batches where id=p_batch_id for update;
 if not found then
  -- A concurrent retry may have waited for the first transaction to remove the
  -- parent. Its receipt is now committed and visible to this fresh statement.
  select d.result into outcome from private.pcp_batch_deletions d where d.batch_id=p_batch_id and d.sector_id=selected;
  if found then return outcome; end if;
  raise exception 'Importação PCP não encontrada no setor selecionado.' using errcode='42501';
 end if;
 select coalesce(array_agg(l.id),array[]::uuid[]) into lots from public.production_lots l
 where l.pcp_import_batch_id=p_batch_id or (batch.generated_op_id is not null and (l.order_id=batch.generated_op_id or l.production_order_id=batch.generated_op_id));
 select coalesce(array_agg(p.id),array[]::uuid[]) into pieces from public.production_pieces p
 where p.pcp_import_batch_id=p_batch_id or p.lot_id=any(lots) or (batch.generated_op_id is not null and p.production_order_id=batch.generated_op_id);
 select coalesce(array_agg(distinct oid),array[]::uuid[]) into orders from (
  select batch.generated_op_id oid union select l.order_id from public.production_lots l where l.id=any(lots)
  union select l.production_order_id from public.production_lots l where l.id=any(lots)
  union select p.production_order_id from public.production_pieces p where p.id=any(pieces)
 ) x where oid is not null;
 -- Lock canonical parents before checking history/exclusivity. FK writers cannot
 -- add a scan or another order child between preflight and the atomic deletion.
 perform 1 from public.production_orders where id=any(orders) order by id for update;
 perform 1 from public.production_lots where id=any(lots) order by id for update;
 perform 1 from public.production_pieces where id=any(pieces) order by id for update;
 -- Only matching auxiliary rows are locked. The BEFORE DELETE guard checks
 -- the actual OLD row even if a malformed non-FK reference arrives later.
 perform 1 from public.quality_nonconformities q where q.piece_id=any(pieces) or q.lot_id=any(lots) or q.production_order_id=any(orders) order by q.id for update;
 perform 1 from public.occurrences o where o.piece_id=any(pieces) or o.lot_id=any(lots) or o.production_order_id=any(orders) or o.order_id=any(orders) order by o.id for update;
 perform 1 from public.production_events e where e.event_type='note' and (e.piece_id=any(pieces) or e.lot_id=any(lots) or e.production_order_id=any(orders)) order by e.id for update;
 -- A backup's path can change without changing its FK. Lock those source rows
 -- before reading any paths, as well as the canonical parents above.
 perform 1 from public.backup_files f where f.import_batch_id=p_batch_id or f.lot_id=any(lots) or f.order_id=any(orders) order by f.id for update;
 if exists(select 1 from public.production_lots l where l.id=any(lots) and
   (l.pcp_import_batch_id is not null and l.pcp_import_batch_id<>p_batch_id
    or l.order_id is not null and not(l.order_id=any(orders))
    or l.production_order_id is not null and not(l.production_order_id=any(orders))
    or not private.ws_matches_in_sector(selected,'production_lots',to_jsonb(l))))
 or exists(select 1 from public.production_pieces p where p.id=any(pieces) and
   (p.pcp_import_batch_id is not null and p.pcp_import_batch_id<>p_batch_id
    or p.lot_id is not null and not(p.lot_id=any(lots))
    or p.production_order_id is not null and not(p.production_order_id=any(orders))
    or not private.ws_matches_in_sector(selected,'production_pieces',to_jsonb(p))))
 or exists(select 1 from public.production_orders o where o.id=any(orders) and not private.ws_matches_in_sector(selected,'production_orders',to_jsonb(o)))
 or exists(select 1 from public.production_lots l where (l.order_id=any(orders) or l.production_order_id=any(orders)) and not(l.id=any(lots)))
 or exists(select 1 from public.production_pieces p where (p.production_order_id=any(orders) or p.lot_id=any(lots) or p.pcp_import_batch_id=p_batch_id) and not(p.id=any(pieces)))
 or exists(select 1 from public.promob_import_batches b where b.id<>p_batch_id and b.generated_op_id=any(orders)) then
  raise exception 'O lote possui vínculos compartilhados ou fora do setor. Nenhum dado foi excluído.' using errcode='23514';
 end if;
 if exists(select 1 from public.backup_files f where
  (f.import_batch_id=p_batch_id or f.lot_id=any(lots) or f.order_id=any(orders)) and
  (f.import_batch_id is not null and f.import_batch_id<>p_batch_id
   or f.lot_id is not null and not(f.lot_id=any(lots))
   or f.order_id is not null and not(f.order_id=any(orders)))) then
  raise exception 'Backup com vínculos compartilhados. Nenhum dado foi excluído.' using errcode='23514';
 end if;
 if exists(
  select 1 from (
   select q.piece_id,q.lot_id,q.production_order_id,null::uuid order_id from public.quality_nonconformities q
   union all select o.piece_id,o.lot_id,o.production_order_id,o.order_id from public.occurrences o
   union all select e.piece_id,e.lot_id,e.production_order_id,null::uuid from public.production_events e where e.event_type='note'
  ) linked where (linked.piece_id=any(pieces) or linked.lot_id=any(lots) or linked.production_order_id=any(orders) or linked.order_id=any(orders))
  and (linked.piece_id is not null and not(linked.piece_id=any(pieces))
   or linked.lot_id is not null and not(linked.lot_id=any(lots))
   or linked.production_order_id is not null and not(linked.production_order_id=any(orders))
   or linked.order_id is not null and not(linked.order_id=any(orders)))
 ) then raise exception 'Registro auxiliar com vínculos compartilhados. Nenhum dado foi excluído.' using errcode='23514'; end if;
 if exists(select 1 from public.production_lots l where l.id=any(lots) and (l.legal_hold is true or l.detail_archived_at is not null)) then
  raise exception 'Lote com retenção legal ou histórico arquivado; exclusão bloqueada.' using errcode='23514';
 end if;
 -- Reference writers take the same per-path lock BEFORE checking the manifest.
 -- Acquire locks in deterministic order, then re-read shared references in the
 -- following statement so a transaction already borrowing a path is visible.
 for candidate_path in select distinct path from (
  select unnest(array[batch.raw_xml_storage_path,batch.raw_json_storage_path,batch.original_storage_path,batch.manifest_storage_path]) path
  union select f.storage_path from public.backup_files f where f.import_batch_id=p_batch_id or f.lot_id=any(lots) or f.order_id=any(orders)
 ) logical_paths where path is not null order by path
 loop
  perform pg_advisory_xact_lock(hashtextextended('pcp-cleanup/productive-backups/'||candidate_path,0));
 end loop;
 -- Exact paths only. Include uploads still awaiting image metadata under this
 -- UUID; the upload parent lock below serializes them with this transaction.
 with candidates as (
  select o.id,o.bucket_id,o.name from storage.objects o where o.bucket_id='pcp-piece-images' and split_part(o.name,'/',1)=p_batch_id::text
  union
  select o.id,o.bucket_id,o.name from storage.objects o where o.bucket_id='productive-backups' and (
   o.name in (batch.raw_xml_storage_path,batch.raw_json_storage_path,batch.original_storage_path,batch.manifest_storage_path)
   or exists(select 1 from public.backup_files f where f.storage_path=o.name and (f.import_batch_id=p_batch_id or f.lot_id=any(lots) or f.order_id=any(orders))))
 ), checked as (
  select c.*, (exists(select 1 from public.pcp_piece_images i where i.storage_path=c.name and i.batch_id<>p_batch_id and c.bucket_id='pcp-piece-images')
   or c.bucket_id='productive-backups' and (
    exists(select 1 from public.promob_import_batches b where b.id<>p_batch_id and c.name in (b.raw_xml_storage_path,b.raw_json_storage_path,b.original_storage_path,b.manifest_storage_path))
    or exists(select 1 from public.backup_files f where f.storage_path=c.name and not(coalesce(f.import_batch_id=p_batch_id,false) or coalesce(f.lot_id=any(lots),false) or coalesce(f.order_id=any(orders),false)))
   )) shared from candidates c
 ) select coalesce(jsonb_agg(jsonb_build_object('id',id,'bucket',bucket_id,'path',name)) filter(where not shared),'[]'::jsonb),count(*) filter(where shared)
 into objects,shared_count from checked;
 insert into private.pcp_delete_call_scope(transaction_id,batch_id,lot_ids,piece_ids,order_ids)
 values(txid_current(),p_batch_id,lots,pieces,orders);
 outcome:=private.delete_pcp_batch_records_v1(p_batch_id);
 delete from private.pcp_delete_call_scope where transaction_id=txid_current();
 if outcome->>'mode'='hard_deleted' then
  outcome:=outcome||jsonb_build_object('cleanup_queued',jsonb_array_length(objects),'preserved_shared_files',shared_count);
  insert into private.pcp_batch_deletions(batch_id,sector_id,requested_by,batch_label,result)
  values(p_batch_id,selected,auth.uid(),coalesce(batch.general_lot_code,batch.file_name),outcome);
  insert into private.pcp_storage_cleanup_files(batch_id,bucket_id,storage_path,storage_object_id)
  select p_batch_id,o->>'bucket',o->>'path',(o->>'id')::uuid from jsonb_array_elements(objects)o;
 elsif outcome->>'mode'<>'cancelled_preserving_history' or not coalesce((outcome->>'success')::boolean,false) then
  raise exception 'Resultado inesperado da exclusão PCP.';
 end if;
 return outcome;
end; $$;
revoke all on function public.delete_promob_import_batch(uuid) from public,anon;
grant execute on function public.delete_promob_import_batch(uuid) to authenticated;

create function public.list_pcp_storage_cleanup(p_batch_id uuid default null,p_limit integer default 100)
returns table(id uuid,batch_id uuid,bucket_id text,storage_path text)
language plpgsql stable security definer set search_path=pg_catalog as $$
declare selected uuid:=private.require_pcp_delete_scope();
begin
 if p_limit is null or p_limit<1 or p_limit>100 then raise exception 'Limite de limpeza inválido.'; end if;
 return query select f.id,f.batch_id,f.bucket_id,f.storage_path from private.pcp_storage_cleanup_files f
 join private.pcp_batch_deletions d on d.batch_id=f.batch_id where d.sector_id=selected and f.completed_at is null
 and (p_batch_id is null or f.batch_id=p_batch_id) order by f.id limit p_limit;
end; $$;
revoke all on function public.list_pcp_storage_cleanup(uuid,integer) from public,anon;
grant execute on function public.list_pcp_storage_cleanup(uuid,integer) to authenticated;

create function public.confirm_pcp_storage_cleanup(p_ids uuid[]) returns integer
language plpgsql security definer set search_path=pg_catalog as $$
declare selected uuid:=private.require_pcp_delete_scope(); remaining integer;
begin
 if p_ids is null or cardinality(p_ids)>100 or array_position(p_ids,null) is not null then raise exception 'Lista de limpeza inválida.'; end if;
 if exists(select 1 from unnest(p_ids) x where not exists(select 1 from private.pcp_storage_cleanup_files f join private.pcp_batch_deletions d on d.batch_id=f.batch_id where f.id=x and d.sector_id=selected)) then
  raise exception 'Limpeza fora do setor selecionado.' using errcode='42501';
 end if;
 -- Storage remove may return success for a denied/nonexistent object. Verify the
 -- authoritative object catalog rather than trusting the client's success flag.
 update private.pcp_storage_cleanup_files f set completed_at=now() where f.id=any(p_ids) and f.completed_at is null
 and not exists(select 1 from storage.objects o where o.bucket_id=f.bucket_id and o.name=f.storage_path);
 select count(*) into remaining from private.pcp_storage_cleanup_files f where f.id=any(p_ids) and f.completed_at is null;
 return remaining;
end; $$;
revoke all on function public.confirm_pcp_storage_cleanup(uuid[]) from public,anon;
grant execute on function public.confirm_pcp_storage_cleanup(uuid[]) to authenticated;

create function public.can_cleanup_pcp_storage_object(p_bucket text,p_path text) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from private.pcp_storage_cleanup_files f
 join private.pcp_batch_deletions d on d.batch_id=f.batch_id
 join storage.objects o on o.id=f.storage_object_id and o.bucket_id=f.bucket_id and o.name=f.storage_path
 where f.bucket_id=p_bucket and f.storage_path=p_path and f.completed_at is null
 and d.sector_id=private.ws_requested_sector()
 and exists(select 1 from public.profiles p where p.id=auth.uid() and p.active is true and p.role in ('admin','manager'))
 and not exists(select 1 from public.promob_import_batches b where b.id=d.batch_id)
 and not exists(select 1 from public.pcp_piece_images i where i.storage_path=f.storage_path and f.bucket_id='pcp-piece-images')
 and (f.bucket_id<>'productive-backups' or (
  not exists(select 1 from public.promob_import_batches b where f.storage_path in (b.raw_xml_storage_path,b.raw_json_storage_path,b.original_storage_path,b.manifest_storage_path))
  and not exists(select 1 from public.backup_files b where b.storage_path=f.storage_path))))
$$;
revoke all on function public.can_cleanup_pcp_storage_object(text,text) from public,anon;
grant execute on function public.can_cleanup_pcp_storage_object(text,text) to authenticated;
create policy pcp_deletion_manifest_read on storage.objects for select to authenticated using(public.can_cleanup_pcp_storage_object(bucket_id,name));
create policy pcp_deletion_manifest_remove on storage.objects for delete to authenticated using(public.can_cleanup_pcp_storage_object(bucket_id,name));
-- Existing bucket-wide admin policies must not bypass an object's identity or
-- shared-reference checks once it belongs to a deletion manifest.
create function public.pcp_cleanup_path_reserved(p_bucket text,p_path text) returns boolean
language sql stable security definer set search_path=pg_catalog as $$
 select exists(select 1 from private.pcp_storage_cleanup_files f where f.bucket_id=p_bucket and f.storage_path=p_path)
$$;
revoke all on function public.pcp_cleanup_path_reserved(text,text) from public,anon;
grant execute on function public.pcp_cleanup_path_reserved(text,text) to authenticated;
create policy pcp_deletion_manifest_guard on storage.objects as restrictive for delete to authenticated
using(not public.pcp_cleanup_path_reserved(bucket_id,name) or public.can_cleanup_pcp_storage_object(bucket_id,name));
create policy pcp_deletion_path_reuse_guard on storage.objects as restrictive for insert to authenticated
with check(not public.pcp_cleanup_path_reserved(bucket_id,name));

-- Reserve queued paths against a new import borrowing a file that is being
-- deleted. These are exact file names, never a user-supplied prefix or glob.
create function private.guard_pcp_cleanup_reference() returns trigger
language plpgsql security definer set search_path=pg_catalog set lock_timeout='2s' as $$
declare payload jsonb:=to_jsonb(new); candidate_path text;
begin
 for candidate_path in select distinct value from unnest(array[payload->>'storage_path',payload->>'raw_xml_storage_path',payload->>'raw_json_storage_path',payload->>'original_storage_path',payload->>'manifest_storage_path']) value where value is not null order by value
 loop
  perform pg_advisory_xact_lock(hashtextextended('pcp-cleanup/productive-backups/'||candidate_path,0));
 end loop;
 if exists(select 1 from private.pcp_storage_cleanup_files f where f.bucket_id='productive-backups'
  and f.storage_path in (payload->>'storage_path',payload->>'raw_xml_storage_path',payload->>'raw_json_storage_path',payload->>'original_storage_path',payload->>'manifest_storage_path')) then
  raise exception 'Arquivo reservado por uma exclusão PCP; envie um novo arquivo.' using errcode='23514';
 end if;
 return new;
end; $$;
revoke all on function private.guard_pcp_cleanup_reference() from public,anon,authenticated;
create trigger pcp_cleanup_reference_guard before insert or update of raw_xml_storage_path,raw_json_storage_path,original_storage_path,manifest_storage_path on public.promob_import_batches for each row execute function private.guard_pcp_cleanup_reference();
create trigger pcp_cleanup_backup_reference_guard before insert or update of storage_path on public.backup_files for each row execute function private.guard_pcp_cleanup_reference();

create function public.lock_pcp_image_upload_parent(p_bucket text,p_path text) returns boolean
language plpgsql security definer set search_path=pg_catalog set lock_timeout='2s' as $$
begin
 if p_bucket<>'pcp-piece-images' then return true; end if;
 if auth.uid() is null then return false; end if;
 perform 1 from public.promob_import_batches b where b.id::text=split_part(p_path,'/',1)
 and private.ws_matches_in_sector(private.ws_requested_sector(),'promob_import_batches',to_jsonb(b)) for key share;
 return found;
end; $$;
revoke all on function public.lock_pcp_image_upload_parent(text,text) from public,anon;
grant execute on function public.lock_pcp_image_upload_parent(text,text) to authenticated;
create policy pcp_image_upload_parent_lock on storage.objects as restrictive for insert to authenticated
with check(public.lock_pcp_image_upload_parent(bucket_id,name));
commit;
