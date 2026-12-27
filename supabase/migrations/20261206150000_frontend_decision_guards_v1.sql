-- Nenhuma decisão vinda do navegador: duas travas no banco.
--
-- 1) create_rework_order: era SECURITY DEFINER e liberada a qualquer usuário
--    logado sem conferir quem chama. Qualquer conta (até "viewer") bloqueava
--    peças e criava peças de reposição. Agora exige gestão de qualidade e
--    acesso à peça, decididos pelo perfil no servidor.
--
-- 2) production_lots: a política de UPDATE deixa admin, manager e operator
--    alterarem qualquer coluna direto pela API, pulando a regra de permissões
--    por status de update_production_lot_status_safely. A trava abaixo só age
--    em escrita direta do cliente (current_user = authenticated); funções do
--    servidor (SECURITY DEFINER) continuam valendo pelas próprias checagens.
BEGIN;

-- 1) Retrabalho ---------------------------------------------------------------
CREATE OR REPLACE FUNCTION private.rework_order_guard_v1(p_payload jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_piece_id uuid;
BEGIN
  IF coalesce(auth.role(), '') = 'service_role' THEN RETURN; END IF;
  IF auth.uid() IS NULL OR NOT public.can_manage_quality() THEN
    RAISE EXCEPTION 'REWORK_PERMISSION_REQUIRED' USING ERRCODE = '42501';
  END IF;
  BEGIN v_piece_id := (p_payload ->> 'piece_id')::uuid;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'REWORK_PIECE_INVALID' USING ERRCODE = '22023'; END;
  IF v_piece_id IS NULL OR NOT public.can_access_production_piece(v_piece_id) THEN
    RAISE EXCEPTION 'REWORK_OUTSIDE_SCOPE' USING ERRCODE = '42501';
  END IF;
END $$;
REVOKE ALL ON FUNCTION private.rework_order_guard_v1(jsonb) FROM PUBLIC, anon, authenticated;

DO $do$
DECLARE src text; marker constant text := 'PERFORM private.rework_order_guard_v1(p_payload);';
BEGIN
  SELECT pg_get_functiondef('public.create_rework_order(jsonb)'::regprocedure) INTO src;
  IF position(marker IN src) = 0 THEN
    -- Insere a trava como primeira instrução do corpo (logo após o BEGIN principal).
    src := regexp_replace(src, '(\nBEGIN\s*\n)', E'\\1  ' || marker || E'\n', '');
    IF position(marker IN src) = 0 THEN RAISE EXCEPTION 'REWORK_GUARD_NOT_APPLIED'; END IF;
    EXECUTE src;
  END IF;
END $do$;

-- 2) Lotes: escrita direta do cliente ------------------------------------------
-- Mesma checagem de célula de update_production_lot_status_safely: expedido
-- exige acesso à célula de expedição; status de embalagem, à de embalagem.
CREATE OR REPLACE FUNCTION private.lot_status_cell_allowed_v1(p_status text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE v_cell text;
BEGIN
  IF p_status = 'shipped' THEN
    SELECT name INTO v_cell FROM sector_workspace.cells
     WHERE active IS TRUE AND lower(btrim(name)) LIKE 'expedi%' ORDER BY name LIMIT 1;
  ELSIF p_status IN ('packed', 'waiting_shipping', 'waiting_packaging', 'ready_to_pack') THEN
    SELECT name INTO v_cell FROM sector_workspace.cells
     WHERE active IS TRUE AND lower(btrim(name)) LIKE 'embalag%' ORDER BY name LIMIT 1;
  END IF;
  RETURN v_cell IS NULL OR public.profile_can_access_cell(v_cell);
END $$;
REVOKE ALL ON FUNCTION private.lot_status_cell_allowed_v1(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.lot_status_cell_allowed_v1(text) TO authenticated;

-- SECURITY INVOKER de propósito: current_user mostra quem executa a escrita
-- (authenticated na API; o dono quando vem de função SECURITY DEFINER).
CREATE OR REPLACE FUNCTION private.production_lot_client_write_guard_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog AS $$
DECLARE
  v_role text;
  v_required text;
  -- Colunas que as telas ainda gravam direto (status, estágio, bloqueio).
  v_client_columns constant text[] := ARRAY['status', 'current_status', 'current_stage', 'blocked_reason', 'updated_at'];
BEGIN
  -- Só a API do cliente passa aqui como "authenticated"; funções do servidor
  -- rodam como dono e já aplicam as próprias regras.
  IF current_user <> 'authenticated' OR coalesce(auth.role(), '') = 'service_role' THEN RETURN NEW; END IF;

  -- get_my_role só devolve papel de perfil ativo.
  v_role := CASE WHEN auth.uid() IS NULL THEN NULL ELSE public.get_my_role() END;
  IF v_role IS NULL THEN RAISE EXCEPTION 'LOT_WRITE_DENIED' USING ERRCODE = '42501'; END IF;
  IF v_role = 'admin' THEN RETURN NEW; END IF;

  IF v_role <> 'manager'
     AND (to_jsonb(NEW) - v_client_columns) IS DISTINCT FROM (to_jsonb(OLD) - v_client_columns) THEN
    RAISE EXCEPTION 'LOT_FIELDS_SERVER_ONLY' USING ERRCODE = '42501';
  END IF;

  -- Mesma regra de update_production_lot_status_safely: o status de destino
  -- define a permissão, e ela vem do perfil no servidor.
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.current_status IS DISTINCT FROM OLD.current_status THEN
    v_required := CASE
      WHEN NEW.status = 'shipped' THEN 'manage_shipping'
      WHEN NEW.status IN ('packed', 'waiting_shipping', 'waiting_packaging', 'ready_to_pack') THEN 'manage_packaging'
      WHEN NEW.status = 'cancelled' THEN 'manage_pcp'
      ELSE 'register_production'
    END;
    IF NOT public.has_permission(v_required) THEN
      RAISE EXCEPTION 'LOT_STATUS_PERMISSION_REQUIRED:%', v_required USING ERRCODE = '42501';
    END IF;
    IF NOT private.lot_status_cell_allowed_v1(NEW.status) THEN
      RAISE EXCEPTION 'LOT_OUTSIDE_CELL_SCOPE' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.production_lot_client_write_guard_v1() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS aa_production_lot_client_write_guard_v1 ON public.production_lots;
-- Nome com "aa_" para rodar antes dos gatilhos que preenchem colunas derivadas.
CREATE TRIGGER aa_production_lot_client_write_guard_v1
  BEFORE UPDATE ON public.production_lots
  FOR EACH ROW EXECUTE FUNCTION private.production_lot_client_write_guard_v1();

-- A política de UPDATE ganha o mesmo WITH CHECK do USING (sem ele, a linha
-- poderia ser regravada para um estado que o próprio USING recusaria).
ALTER POLICY lots_update_admin_manager_operator ON public.production_lots
  WITH CHECK (public.get_my_role() = ANY (ARRAY['admin'::text, 'manager'::text, 'operator'::text]));

COMMIT;
