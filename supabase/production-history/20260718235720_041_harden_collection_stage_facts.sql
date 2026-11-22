-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20260718235720 / nome 041_harden_collection_stage_facts. Registro histórico: NÃO reaplicar.

-- A view é consumida somente pelo RPC SECURITY DEFINER de snapshot.
-- security_invoker evita que uma consulta direta contorne RLS das tabelas-base.
ALTER VIEW public.collection_stage_facts SET (security_invoker = true);

REVOKE ALL ON public.collection_stage_facts FROM anon, authenticated;

NOTIFY pgrst, 'reload schema';
