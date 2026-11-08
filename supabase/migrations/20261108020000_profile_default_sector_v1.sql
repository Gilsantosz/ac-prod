-- Setor padrão por perfil: o usuário escolhe em qual setor o sistema abre.
-- A escolha só aceita setores ativos que o próprio usuário já pode ler; a
-- autorização de cada leitura continua sendo validada a cada requisição.
BEGIN;
SET LOCAL lock_timeout='5s';
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS default_sector_id uuid REFERENCES public.sectors(id) ON DELETE SET NULL;
COMMENT ON COLUMN public.profiles.default_sector_id IS
  'Setor aberto automaticamente ao entrar. Preferência do usuário; não concede acesso.';

CREATE OR REPLACE FUNCTION public.set_my_default_sector_v1(p_sector_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog'
AS $function$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR auth.role() IS DISTINCT FROM 'authenticated'
     OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=actor AND active IS TRUE) THEN
    RAISE EXCEPTION 'Sem permissão para alterar o setor padrão.' USING errcode='42501';
  END IF;
  IF p_sector_id IS NOT NULL AND (
     NOT EXISTS(SELECT 1 FROM public.sectors WHERE id=p_sector_id AND active IS TRUE)
     OR NOT coalesce(private.sector_can_read(p_sector_id), false)) THEN
    RAISE EXCEPTION 'Setor inválido ou sem autorização.' USING errcode='42501';
  END IF;
  UPDATE public.profiles SET default_sector_id=p_sector_id, updated_at=now() WHERE id=actor;
  RETURN jsonb_build_object('default_sector_id', p_sector_id);
END
$function$;
ALTER FUNCTION public.set_my_default_sector_v1(uuid) OWNER TO postgres;
REVOKE ALL ON FUNCTION public.set_my_default_sector_v1(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_default_sector_v1(uuid) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
