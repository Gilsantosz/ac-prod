-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260803045504 / nome finish_security_policy_hardening. Registro histórico: NÃO reaplicar.

-- AC.Prod — fechamento dos avisos de segurança/RLS após o P0.

begin;

-- Overloads legados não são usados pelo frontend atual. Permanecem disponíveis
-- apenas ao service_role e com resolução de objetos determinística.
alter function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, text, jsonb
) set search_path = pg_catalog, public, pg_temp;

alter function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, uuid, jsonb
) set search_path = pg_catalog, public, pg_temp;

alter function public.collect_replacement_stage(
  text, uuid, uuid, text, text, uuid, uuid, uuid
) set search_path = pg_catalog, public, pg_temp;

revoke execute on function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, text, jsonb
) from public, anon, authenticated;
revoke execute on function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, uuid, jsonb
) from public, anon, authenticated;
revoke execute on function public.collect_replacement_stage(
  text, uuid, uuid, text, text, uuid, uuid, uuid
) from public, anon, authenticated;

grant execute on function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, text, jsonb
) to service_role;
grant execute on function public.collect_replacement_stage(
  text, uuid, uuid, uuid, uuid, uuid, text, uuid, jsonb
) to service_role;
grant execute on function public.collect_replacement_stage(
  text, uuid, uuid, text, text, uuid, uuid, uuid
) to service_role;

-- Evita duas policies permissivas concorrendo no SELECT. A leitura continua
-- separada; mutações ficam divididas por comando e exigem autorização.
drop policy if exists quality_defect_catalog_manage
  on public.quality_defect_catalog;

create policy quality_defect_catalog_insert
  on public.quality_defect_catalog
  for insert to authenticated
  with check ((select public.can_manage_quality()));

create policy quality_defect_catalog_update
  on public.quality_defect_catalog
  for update to authenticated
  using ((select public.can_manage_quality()))
  with check ((select public.can_manage_quality()));

create policy quality_defect_catalog_delete
  on public.quality_defect_catalog
  for delete to authenticated
  using ((select public.can_manage_quality()));

drop policy if exists workstation_operator_authorizations_manage
  on public.workstation_operator_authorizations;

create policy workstation_operator_authorizations_insert
  on public.workstation_operator_authorizations
  for insert to authenticated
  with check ((select public.can_manage_operators()));

create policy workstation_operator_authorizations_update
  on public.workstation_operator_authorizations
  for update to authenticated
  using ((select public.can_manage_operators()))
  with check ((select public.can_manage_operators()));

create policy workstation_operator_authorizations_delete
  on public.workstation_operator_authorizations
  for delete to authenticated
  using ((select public.can_manage_operators()));

-- Índices da validação de posto: mantêm login/contexto de operador fora de
-- varreduras quando o cadastro crescer.
create index if not exists idx_workstation_authorizations_operator_active
  on public.workstation_operator_authorizations (operator_id, valid_from desc)
  where is_active;

create index if not exists idx_workstation_authorizations_cell
  on public.workstation_operator_authorizations (cell_id)
  where cell_id is not null;

create index if not exists idx_workstation_authorizations_machine
  on public.workstation_operator_authorizations (machine_id)
  where machine_id is not null;

create index if not exists idx_workstation_authorizations_authorized_by
  on public.workstation_operator_authorizations (authorized_by)
  where authorized_by is not null;

commit;
