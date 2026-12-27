-- Plano de ação 5W2H não salvava (teste de usabilidade de 20/12/2026, P-02).
--
-- Sintoma: ao salvar uma ação, a Qualidade recebia 42501
-- "permission denied for view quality_nonconformities". Como "Encerrar NC" exige todas
-- as ações verificadas, a NC com plano de ação também não podia ser encerrada.
--
-- Causa: o gatilho quality_action_cycle_v1 (SECURITY INVOKER) travava a NC com
-- SELECT ... FOR UPDATE através da visão sector_workspace.quality_nonconformities.
-- Travar uma visão exige UPDATE, e o esquema sector_workspace só recebe GRANT SELECT
-- (20261001171651_sector_workspace_isolation_v1.sql).
--
-- Correção: a visibilidade da NC no setor continua conferida pela mesma visão, sem trava;
-- a trava da linha (que impede incluir ação enquanto a NC é encerrada) passa para uma
-- função mínima SECURITY DEFINER sobre a tabela base. As demais regras ficam iguais.

DO $$
DECLARE source text := lower(pg_get_functiondef('public.validate_quality_action_cycle_v1()'::regprocedure));
BEGIN
  IF position('for update' IN source) = 0
     OR position('quality_nonconformities where id=new.nonconformity_id' IN source) = 0 THEN
    RAISE EXCEPTION 'QUALITY_ACTION_CYCLE_DRIFT: a definição atual difere da esperada; revise antes de aplicar.';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.lock_quality_nc_status_v1(p_nc_id uuid)
RETURNS text
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT status FROM public.quality_nonconformities WHERE id = p_nc_id FOR UPDATE
$$;

COMMENT ON FUNCTION private.lock_quality_nc_status_v1(uuid) IS
  'Trava a NC e devolve o status para o gatilho de ações 5W2H. A visibilidade no setor é conferida antes, pela visão sector_workspace.';
REVOKE ALL ON FUNCTION private.lock_quality_nc_status_v1(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.lock_quality_nc_status_v1(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.validate_quality_action_cycle_v1()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
declare nc_status text;
begin
 -- Mesma regra de visibilidade de antes: a NC precisa estar no setor de quem grava.
 perform 1 from sector_workspace.quality_nonconformities where id=new.nonconformity_id;
 if found then nc_status := private.lock_quality_nc_status_v1(new.nonconformity_id); end if;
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
