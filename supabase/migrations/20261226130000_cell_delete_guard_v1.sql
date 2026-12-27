-- Excluir célula (página Capacidade > Células, máquinas e metas).
--
-- Toda célula criada pela tela ganha na hora uma linha em public.sector_cells (o setor dela), e
-- essa linha usa ON DELETE RESTRICT: nenhuma célula podia ser excluída, nem a que acabou de ser
-- criada por engano ("violates foreign key constraint sector_cells_cell_id_fkey").
--
-- A regra passa a ser a mesma da máquina (20261224050000): com máquinas, produção, pessoas ou outro
-- setor ligados a ela, a exclusão é recusada com motivo legível e a saída é desativar. Sem nada
-- disso, o vínculo com o setor e as metas dela saem junto.
-- DETAIL traz os motivos em JSON e HINT o código, para a tela montar a mensagem.
-- Revertível por supabase/rollbacks/20261226130000_cell_delete_guard_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION private.cell_delete_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
 reasons text[]:='{}';
 -- Tabelas grandes de coleta: comparação exata, para usar o índice pelo nome da célula.
 spellings text[]:=ARRAY[OLD.name,btrim(OLD.name),upper(btrim(OLD.name)),lower(btrim(OLD.name))];
BEGIN
 IF EXISTS(SELECT 1 FROM public.production_machines WHERE lower(btrim(cell_name))=lower(btrim(OLD.name))) THEN
  reasons:=reasons||'machines'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_collection_events WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.coletas_producao WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.production_stage_readings WHERE cell_name=ANY(spellings))
  OR EXISTS(SELECT 1 FROM public.manual_production_records WHERE cell_name=ANY(spellings)) THEN
  reasons:=reasons||'production'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.occurrences WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.quality_nonconformities WHERE cell_id=OLD.id) THEN
  reasons:=reasons||'occurrences'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.operator_cell_assignments WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.operators WHERE primary_cell_id=OLD.id) THEN
  reasons:=reasons||'operators'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.collection_work_teams WHERE cell_id=OLD.id) THEN reasons:=reasons||'teams'::text; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_allocations WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.hr_capacity_models WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.hr_schedules WHERE cell_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.hr_absences WHERE cell_id=OLD.id) THEN
  reasons:=reasons||'people'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.production_routes WHERE lower(btrim(cell_name))=lower(btrim(OLD.name))) THEN
  reasons:=reasons||'routes'::text;
 END IF;
 IF (SELECT count(*) FROM public.sector_cells WHERE cell_id=OLD.id)>1 THEN reasons:=reasons||'sectors'::text; END IF;
 IF cardinality(reasons)>0 THEN
  RAISE EXCEPTION 'Esta célula está em uso no LeoFlow e não pode ser excluída. Desative a célula.'
   USING errcode='23503',detail=to_jsonb(reasons)::text,hint='CELL_IN_USE';
 END IF;
 DELETE FROM public.production_daily_goals WHERE lower(btrim(cell_name))=lower(btrim(OLD.name));
 DELETE FROM public.sector_cells WHERE cell_id=OLD.id;
 RETURN OLD;
END
$function$;
REVOKE ALL ON FUNCTION private.cell_delete_guard_v1() FROM PUBLIC;

-- "zz": roda depois de ws_sector_write_guard, que confere o setor e a permissão de quem exclui.
DROP TRIGGER IF EXISTS zz_cell_delete_guard_v1 ON public.cells;
CREATE TRIGGER zz_cell_delete_guard_v1 BEFORE DELETE ON public.cells
 FOR EACH ROW EXECUTE FUNCTION private.cell_delete_guard_v1();
COMMIT;
NOTIFY pgrst, 'reload schema';
