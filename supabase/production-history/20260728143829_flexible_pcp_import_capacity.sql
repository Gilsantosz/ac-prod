-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728143829 / nome flexible_pcp_import_capacity. Registro histórico: NÃO reaplicar.

-- The 500-row chunk is an internal performance default, never a business
-- limit. Keep imports flexible for files above the usual 3,000-piece profile.

alter table public.pcp_import_chunks
  drop constraint if exists pcp_import_chunks_row_count_check;

alter table public.pcp_import_chunks
  add constraint pcp_import_chunks_row_count_check
  check (row_count > 0);

update storage.buckets
set file_size_limit = null
where id = 'pcp-imports';
