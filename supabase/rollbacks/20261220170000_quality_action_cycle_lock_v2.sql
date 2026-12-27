-- Desfaz 20261220170000_quality_action_cycle_lock_v2: volta o gatilho das ações 5W2H para a
-- trava pela visão sector_workspace (o erro 42501 do P-02 volta) e remove a função de trava.
CREATE OR REPLACE FUNCTION public.validate_quality_action_cycle_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
declare nc_status text;
begin
 select status into nc_status from sector_workspace.quality_nonconformities where id=new.nonconformity_id for update;
 if nc_status is null or nc_status='closed' then raise exception 'NC indisponível ou encerrada: não é possível alterar ações.'; end if;
 if nullif(btrim(new.what),'') is null or nullif(btrim(new.who_owner_name),'') is null or new.when_deadline is null then raise exception 'Informe ação, responsável e prazo.'; end if;
 if new.status in ('completed','verified','cancelled') and nullif(btrim(new.result_notes),'') is null then raise exception 'Registre a evidência/resultado ou a justificativa de cancelamento.'; end if;
 if new.status='verified' then
   if not new.efficacy_verified then raise exception 'Confirme a eficácia após a execução.'; end if;
   new.efficacy_verified_at := now(); new.efficacy_verified_by := auth.uid();
 else
   new.efficacy_verified := false; new.efficacy_verified_at := null; new.efficacy_verified_by := null;
 end if;
 return new;
end $function$;

DROP FUNCTION IF EXISTS private.lock_quality_nc_status_v1(uuid);
