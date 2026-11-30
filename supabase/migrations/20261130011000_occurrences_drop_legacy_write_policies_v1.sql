-- Ocorrências: remove as três políticas de escrita antigas que anulavam o escopo.
--
-- Políticas permissivas se somam (OU). As antigas occurrences_insert/update/delete
-- (papel public) liberavam gravar, editar e apagar ocorrências em QUALQUER célula
-- bastando ser o autor (auth.uid() = created_by), contornando as escopadas
-- occurrences_scoped_* (célula do perfil + permissão manage_occurrences; apagar só
-- admin/gestor). O alerta multiple_permissive_policies do Supabase apontava os pares.
--
-- Uso real (29/11/2026): 1 ocorrência criada em 90 dias, por um administrador, que
-- continua coberto pelas escopadas. Leitura não muda (occurrences_scoped_read + limites
-- restritivos de setor).
--
-- Guardas: as três escopadas precisam existir com a definição revisada; as antigas
-- precisam estar exatamente como revisadas.
SET LOCAL lock_timeout = '3s';

DO $migration$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'occurrences'
                 AND policyname IN ('occurrences_insert', 'occurrences_update', 'occurrences_delete')) THEN
    RETURN; -- já aplicada
  END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'occurrences' AND permissive = 'PERMISSIVE'
        AND roles = '{authenticated}'::name[] AND (
          (policyname = 'occurrences_scoped_insert' AND cmd = 'INSERT'
             AND with_check = '(profile_can_access_cell(cell) AND has_permission(''manage_occurrences''::text))')
       OR (policyname = 'occurrences_scoped_update' AND cmd = 'UPDATE'
             AND qual = '(profile_can_access_cell(cell) AND has_permission(''manage_occurrences''::text))'
             AND with_check = '(profile_can_access_cell(cell) AND has_permission(''manage_occurrences''::text))')
       OR (policyname = 'occurrences_scoped_delete' AND cmd = 'DELETE'
             AND qual = '(profile_can_access_cell(cell) AND (get_my_role() = ANY (ARRAY[''admin''::text, ''manager''::text])))'))) <> 3 THEN
    RAISE EXCEPTION 'OCCURRENCES_SCOPED_POLICIES_CHANGED';
  END IF;

  IF (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'occurrences' AND permissive = 'PERMISSIVE'
        AND roles = '{public}'::name[] AND (
          (policyname = 'occurrences_insert' AND cmd = 'INSERT' AND qual IS NULL
             AND with_check = '((( SELECT auth.uid() AS uid) = created_by) OR (get_my_role() = ''admin''::text))')
       OR (policyname IN ('occurrences_update', 'occurrences_delete') AND cmd IN ('UPDATE', 'DELETE')
             AND qual = '((( SELECT auth.uid() AS uid) = created_by) OR (get_my_role() = ''admin''::text))'))) <> 3 THEN
    RAISE EXCEPTION 'OCCURRENCES_LEGACY_POLICIES_CHANGED';
  END IF;

  DROP POLICY occurrences_insert ON public.occurrences;
  DROP POLICY occurrences_update ON public.occurrences;
  DROP POLICY occurrences_delete ON public.occurrences;
END
$migration$;
