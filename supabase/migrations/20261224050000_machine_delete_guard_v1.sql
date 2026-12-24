-- Excluir máquina que tem metas (página Células, máquinas e metas).
--
-- A tabela de metas por máquina (20261115030000) nasceu com a chave estrangeira sem regra
-- de exclusão: qualquer máquina com meta cadastrada, mesmo de teste, ficava impossível de
-- excluir ("violates foreign key constraint production_machine_goals_machine_id_fkey").
--
-- 1) As metas da máquina passam a ser apagadas junto com ela (ON DELETE CASCADE).
-- 2) Essa trava, sem querer, também protegia máquinas em uso: as tabelas de coleta e de
--    produção usam ON DELETE SET NULL, e excluir a máquina apagaria o vínculo dela em todo o
--    histórico. A proteção passa a ser explícita: com produção, equipe ou pessoas vinculadas,
--    a exclusão é recusada com um motivo legível e a saída é desativar a máquina.
-- DETAIL traz os motivos em JSON e HINT o código, para a tela montar a mensagem.
-- Revertível por supabase/rollbacks/20261224050000_machine_delete_guard_v1.sql
BEGIN;
SET LOCAL lock_timeout='5s';

CREATE OR REPLACE FUNCTION private.production_machine_delete_guard_v1()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE reasons text[]:='{}';
BEGIN
 IF EXISTS(SELECT 1 FROM public.production_collection_events WHERE machine_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.production_stage_readings WHERE machine_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.production_entries WHERE machine_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.coletas_producao WHERE machine_id=OLD.id) THEN
  reasons:=reasons||'production'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.occurrences WHERE machine_id=OLD.id) THEN reasons:=reasons||'occurrences'::text; END IF;
 IF EXISTS(SELECT 1 FROM public.operator_machine_assignments WHERE machine_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.operators WHERE primary_machine_id=OLD.id) THEN
  reasons:=reasons||'operators'::text;
 END IF;
 IF EXISTS(SELECT 1 FROM public.collection_work_teams WHERE machine_id=OLD.id) THEN reasons:=reasons||'teams'::text; END IF;
 IF EXISTS(SELECT 1 FROM public.hr_allocations WHERE machine_id=OLD.id)
  OR EXISTS(SELECT 1 FROM public.hr_capacity_models WHERE machine_id=OLD.id) THEN
  reasons:=reasons||'people'::text;
 END IF;
 IF cardinality(reasons)>0 THEN
  RAISE EXCEPTION 'Esta máquina tem histórico no LeoFlow e não pode ser excluída. Desative a máquina.'
   USING errcode='23503',detail=to_jsonb(reasons)::text,hint='MACHINE_IN_USE';
 END IF;
 RETURN OLD;
END
$function$;
REVOKE ALL ON FUNCTION private.production_machine_delete_guard_v1() FROM PUBLIC;
-- "zz_": roda depois de ws_sector_write_guard, que recusa antes quem não é do setor.
DROP TRIGGER IF EXISTS zz_production_machine_delete_guard_v1 ON public.production_machines;
CREATE TRIGGER zz_production_machine_delete_guard_v1 BEFORE DELETE ON public.production_machines
 FOR EACH ROW EXECUTE FUNCTION private.production_machine_delete_guard_v1();

ALTER TABLE public.production_machine_goals
 DROP CONSTRAINT IF EXISTS production_machine_goals_machine_id_fkey,
 ADD CONSTRAINT production_machine_goals_machine_id_fkey
  FOREIGN KEY (machine_id) REFERENCES public.production_machines(id) ON DELETE CASCADE;

COMMIT;
NOTIFY pgrst, 'reload schema';
