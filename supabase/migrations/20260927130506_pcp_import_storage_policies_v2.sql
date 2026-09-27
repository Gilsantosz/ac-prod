-- Allow PCP managers to archive and redownload original import files.
-- The bucket remains private; access is limited by authenticated app roles.

drop policy if exists productive_backups_select_admin_manager on storage.objects;
create policy productive_backups_select_admin_manager
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'productive-backups'
    and public.get_my_role() in ('admin', 'manager')
  );

drop policy if exists productive_backups_insert_admin_manager on storage.objects;
create policy productive_backups_insert_admin_manager
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'productive-backups'
    and public.get_my_role() in ('admin', 'manager')
  );

drop policy if exists productive_backups_delete_admin_manager on storage.objects;
create policy productive_backups_delete_admin_manager
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'productive-backups'
    and public.get_my_role() in ('admin', 'manager')
  );
