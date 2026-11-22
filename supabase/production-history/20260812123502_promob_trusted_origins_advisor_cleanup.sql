-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260812123502 / nome promob_trusted_origins_advisor_cleanup. Registro histórico: NÃO reaplicar.

create index if not exists idx_promob_trusted_origins_created_by
  on public.promob_trusted_origins (created_by);

drop policy if exists promob_trusted_origins_service_role
  on public.promob_trusted_origins;
create policy promob_trusted_origins_service_role
on public.promob_trusted_origins
for all
to service_role
using (true)
with check (true);
