-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260728144407 / nome pcp_manifest_fk_indexes. Registro histórico: NÃO reaplicar.

create index if not exists idx_pcp_import_chunks_created_by
  on public.pcp_import_chunks (created_by);
create index if not exists idx_pcp_import_manifests_created_by
  on public.pcp_import_manifests (created_by);
