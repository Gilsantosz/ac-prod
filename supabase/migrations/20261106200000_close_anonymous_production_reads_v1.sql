-- Segurança: contadores em tempo real (cliente, pedido, quantidades) e cadastro de
-- máquinas podiam ser lidos sem login com a chave pública do app. A leitura passa
-- a exigir usuário autenticado; as políticas restritivas de setor continuam valendo.
SET LOCAL lock_timeout='3s';
ALTER POLICY production_realtime_counters_select ON public.production_realtime_counters TO authenticated;
ALTER POLICY production_machines_select ON public.production_machines TO authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.production_realtime_counters FROM anon;
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON public.production_machines FROM anon;
-- Higiene: função interna do índice de busca não precisa de EXECUTE para PUBLIC.
REVOKE ALL ON FUNCTION private.piece_search_text_v1(public.production_pieces) FROM PUBLIC, anon, authenticated;
