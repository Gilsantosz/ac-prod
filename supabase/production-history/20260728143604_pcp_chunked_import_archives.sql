-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728143604 / nome pcp_chunked_import_archives. Registro histórico: NÃO reaplicar.

-- Resumable PCP imports: the browser uploads the original binary directly to
-- Storage, then commits verified 500-row normalized chunks.

alter table public.promob_import_batches
  add column if not exists original_storage_path text,
  add column if not exists normalized_storage_prefix text,
  add column if not exists manifest_storage_path text,
  add column if not exists parser_version text,
  add column if not exists backup_verified_at timestamptz;

create table if not exists public.pcp_import_chunks (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.promob_import_batches(id) on delete cascade,
  chunk_number integer not null check (chunk_number > 0),
  total_chunks integer not null check (total_chunks > 0 and chunk_number <= total_chunks),
  source_line integer not null check (source_line > 0),
  last_source_line integer not null check (last_source_line >= source_line),
  row_count integer not null check (row_count > 0 and row_count <= 1000),
  row_hash text not null check (length(row_hash) = 64),
  normalized_storage_path text not null,
  status text not null default 'pending'
    check (status in ('pending', 'upload_verified', 'processing', 'processed', 'error')),
  retry_count integer not null default 0 check (retry_count >= 0),
  error_message text,
  verified_at timestamptz,
  processed_at timestamptz,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (batch_id, chunk_number),
  unique (batch_id, source_line)
);

create index if not exists idx_pcp_import_chunks_resume
  on public.pcp_import_chunks (batch_id, status, chunk_number);

create table if not exists public.pcp_import_manifests (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null unique references public.promob_import_batches(id) on delete cascade,
  original_storage_path text not null,
  normalized_storage_prefix text not null,
  manifest_storage_path text not null,
  original_sha256 text not null check (length(original_sha256) = 64),
  normalized_sha256 text not null check (length(normalized_sha256) = 64),
  manifest_sha256 text not null check (length(manifest_sha256) = 64),
  source_size bigint not null check (source_size >= 0),
  rows_count integer not null check (rows_count >= 0),
  chunks_count integer not null check (chunks_count >= 0),
  parser_version text not null,
  status text not null default 'verified' check (status in ('pending', 'verified', 'error', 'expired')),
  verified_at timestamptz,
  retention_until timestamptz not null default (now() + interval '3 years'),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_pcp_import_manifests_retention
  on public.pcp_import_manifests (retention_until)
  where status = 'verified';

alter table public.pcp_import_chunks enable row level security;
alter table public.pcp_import_manifests enable row level security;

drop policy if exists pcp_import_chunks_owner_manage on public.pcp_import_chunks;
create policy pcp_import_chunks_owner_manage
on public.pcp_import_chunks
for all
to authenticated
using (
  exists (
    select 1
    from public.promob_import_batches batch
    where batch.id = pcp_import_chunks.batch_id
      and (
        batch.imported_by = (select auth.uid())
        or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
      )
  )
)
with check (
  created_by = (select auth.uid())
  and exists (
    select 1
    from public.promob_import_batches batch
    where batch.id = pcp_import_chunks.batch_id
      and (
        batch.imported_by = (select auth.uid())
        or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
      )
  )
);

drop policy if exists pcp_import_manifests_owner_read on public.pcp_import_manifests;
create policy pcp_import_manifests_owner_read
on public.pcp_import_manifests
for select
to authenticated
using (
  exists (
    select 1
    from public.promob_import_batches batch
    where batch.id = pcp_import_manifests.batch_id
      and (
        batch.imported_by = (select auth.uid())
        or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
      )
  )
);

drop policy if exists pcp_import_manifests_owner_insert on public.pcp_import_manifests;
create policy pcp_import_manifests_owner_insert
on public.pcp_import_manifests
for insert
to authenticated
with check (
  created_by = (select auth.uid())
  and exists (
    select 1
    from public.promob_import_batches batch
    where batch.id = pcp_import_manifests.batch_id
      and (
        batch.imported_by = (select auth.uid())
        or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
      )
  )
);

drop policy if exists pcp_import_manifests_owner_update on public.pcp_import_manifests;
create policy pcp_import_manifests_owner_update
on public.pcp_import_manifests
for update
to authenticated
using (
  exists (
    select 1
    from public.promob_import_batches batch
    where batch.id = pcp_import_manifests.batch_id
      and (
        batch.imported_by = (select auth.uid())
        or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
      )
  )
)
with check (created_by = (select auth.uid()));

grant select, insert, update, delete on public.pcp_import_chunks to authenticated;
grant select, insert, update on public.pcp_import_manifests to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('pcp-imports', 'pcp-imports', false, 104857600)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit;

drop policy if exists pcp_import_objects_owner_read on storage.objects;
create policy pcp_import_objects_owner_read
on storage.objects
for select
to authenticated
using (
  bucket_id = 'pcp-imports'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.get_my_role()) in ('admin', 'manager', 'supervisor')
  )
);

drop policy if exists pcp_import_objects_owner_insert on storage.objects;
create policy pcp_import_objects_owner_insert
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'pcp-imports'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists pcp_import_objects_owner_update on storage.objects;
create policy pcp_import_objects_owner_update
on storage.objects
for update
to authenticated
using (
  bucket_id = 'pcp-imports'
  and (storage.foldername(name))[1] = (select auth.uid())::text
)
with check (
  bucket_id = 'pcp-imports'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists pcp_import_objects_owner_delete on storage.objects;
create policy pcp_import_objects_owner_delete
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'pcp-imports'
  and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or (select public.get_my_role()) in ('admin', 'manager')
  )
);
