-- Optional cutting-plan images, isolated by import and the parent's sector RLS.
begin;
create table public.pcp_piece_images (
  id uuid primary key default gen_random_uuid(),
  batch_id uuid not null references public.promob_import_batches(id) on delete cascade,
  file_key text not null check (file_key = upper(file_key) and length(file_key) between 1 and 255 and file_key !~ '[/\\]'),
  original_name text not null check (length(original_name) between 1 and 255),
  storage_path text not null unique,
  content_type text not null check (content_type in ('image/bmp','image/png','image/jpeg','image/webp')),
  byte_size bigint not null check (byte_size between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  uploaded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique(batch_id, file_key),
  check (split_part(storage_path,'/',1) = batch_id::text)
);
create index pcp_piece_images_uploaded_by_idx on public.pcp_piece_images(uploaded_by);
alter table public.pcp_piece_images enable row level security;
revoke all on public.pcp_piece_images from anon, authenticated;
grant select, insert on public.pcp_piece_images to authenticated;
grant all on public.pcp_piece_images to service_role;
create policy pcp_images_read on public.pcp_piece_images for select to authenticated
using (exists (select 1 from public.promob_import_batches b where b.id = batch_id));
create policy pcp_images_insert on public.pcp_piece_images for insert to authenticated
with check (
  public.get_my_role() in ('admin','manager') and uploaded_by = (select auth.uid())
  and exists (select 1 from public.promob_import_batches b where b.id = batch_id)
  and exists (select 1 from storage.objects o where o.bucket_id='pcp-piece-images' and o.name=storage_path and o.owner_id=(select auth.uid())::text)
  and exists (select 1 from public.pcp_import_rows r where r.batch_id=pcp_piece_images.batch_id
    and upper(btrim(regexp_replace(replace(coalesce(r.raw_cells->>23,r.normalized_payload->'raw_cells'->>23,''),chr(92),'/'),'^.*/',''))) = file_key)
);
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('pcp-piece-images','pcp-piece-images',false,10485760,array['image/bmp','image/png','image/jpeg','image/webp']);
create policy pcp_piece_images_storage_read on storage.objects for select to authenticated
using (bucket_id='pcp-piece-images' and exists (
  select 1 from public.promob_import_batches b where b.id::text = split_part(name,'/',1)
));
create policy pcp_piece_images_storage_insert on storage.objects for insert to authenticated
with check (bucket_id='pcp-piece-images' and public.get_my_role() in ('admin','manager')
  and exists (select 1 from public.promob_import_batches b where b.id::text = split_part(name,'/',1)));
-- Only allow cleanup of the caller's uploads which were not linked to a piece.
create policy pcp_piece_images_storage_cleanup on storage.objects for delete to authenticated
using (bucket_id='pcp-piece-images' and owner_id=(select auth.uid())::text
  and public.get_my_role() in ('admin','manager')
  and exists (select 1 from public.promob_import_batches b where b.id::text = split_part(name,'/',1))
  and not exists (select 1 from public.pcp_piece_images i where i.storage_path=name));
commit;
