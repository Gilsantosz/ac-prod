-- The PCP importer and original-file downloads both use this private bucket.
-- Existing permissions are managed by pcp_import_storage_policies_v2.
-- Provision the missing bucket without touching any objects, imports or policies.
INSERT INTO storage.buckets (id, name, public)
VALUES ('productive-backups', 'productive-backups', false)
ON CONFLICT (id) DO NOTHING;
