-- Desfaz 20261217160000_capacity_collection_notice_v1: remove a função do aviso na coleta,
-- tira o campo collection_notice da configuração aceita pelo cap_command e apaga a coluna.
DROP FUNCTION IF EXISTS public.get_operator_collection_notices_v1(text);

DO $rollback$
DECLARE
  definition text;
  needle text := '"timezone","show_own_absences_in_collection","collection_notice"]}';
  replacement text := '"timezone","show_own_absences_in_collection"]}';
BEGIN
  SELECT pg_get_functiondef('private.cap_command(uuid,uuid,text,text,jsonb,integer)'::regprocedure) INTO definition;
  IF (length(definition) - length(replace(definition, needle, ''))) / length(needle) = 1 THEN
    EXECUTE replace(definition, needle, replacement);
  END IF;
END $rollback$;

ALTER TABLE public.cap_settings DROP CONSTRAINT IF EXISTS cap_settings_collection_notice_shape;
ALTER TABLE public.cap_settings DROP COLUMN IF EXISTS collection_notice;
