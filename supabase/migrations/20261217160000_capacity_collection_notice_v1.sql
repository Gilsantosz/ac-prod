-- Aviso de ausências e férias na coleta.
-- 1. cap_settings.collection_notice: o que mostrar ao colaborador (tipos, prévias, janela de dias).
-- 2. cap_command aceita o novo campo na configuração do setor (mesmo salvamento da Capacidade).
-- 3. get_operator_collection_notices_v1: com o token da sessão operacional, devolve só as ausências
--    do próprio operador (e da equipe da sessão), sem observações, conforme o filtro do setor.
ALTER TABLE public.cap_settings
  ADD COLUMN collection_notice jsonb NOT NULL
    DEFAULT '{"kinds":["ferias","folga","treinamento","falta","falta_parcial"],"include_previa":true,"days_ahead":30,"days_back":7}'::jsonb;

ALTER TABLE public.cap_settings
  ADD CONSTRAINT cap_settings_collection_notice_shape CHECK (
    jsonb_typeof(collection_notice) = 'object'
    AND octet_length(collection_notice::text) <= 1024
    AND jsonb_typeof(collection_notice->'kinds') = 'array'
    AND (collection_notice->'kinds') <@ '["falta","falta_parcial","atraso","saida_antecipada","atestado","ferias","folga","afastamento","treinamento"]'::jsonb
    AND jsonb_typeof(collection_notice->'include_previa') = 'boolean'
    AND jsonb_typeof(collection_notice->'days_ahead') = 'number'
    AND jsonb_typeof(collection_notice->'days_back') = 'number'
    AND (collection_notice->>'days_ahead')::numeric BETWEEN 0 AND 120
    AND (collection_notice->>'days_back')::numeric BETWEEN 0 AND 60
  );

DO $migration$
DECLARE
  definition text;
  needle text := '"timezone","show_own_absences_in_collection"]}';
  replacement text := '"timezone","show_own_absences_in_collection","collection_notice"]}';
BEGIN
  SELECT pg_get_functiondef('private.cap_command(uuid,uuid,text,text,jsonb,integer)'::regprocedure) INTO definition;
  IF (length(definition) - length(replace(definition, needle, ''))) / length(needle) <> 1 THEN
    RAISE EXCEPTION 'CAP_COLLECTION_NOTICE_LINEAGE_CHANGED';
  END IF;
  EXECUTE replace(definition, needle, replacement);
END $migration$;

CREATE FUNCTION public.get_operator_collection_notices_v1(p_session_token text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_session_id uuid;
  v_operator uuid;
  v_people uuid[];
  v_items jsonb;
BEGIN
  IF p_session_token IS NULL OR length(p_session_token) NOT BETWEEN 16 AND 512 THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão inválida.');
  END IF;
  SELECT s.id, s.operator_id INTO v_session_id, v_operator
    FROM public.operator_sessions s
   WHERE s.token_hash = encode(sha256(convert_to(p_session_token, 'UTF8')), 'hex')
     AND s.ended_at IS NULL AND s.revoked_at IS NULL AND s.expires_at > now();
  IF v_session_id IS NULL THEN
    RETURN jsonb_build_object('success', false, 'error', 'Sessão expirada ou encerrada.');
  END IF;

  -- O operador da sessão e, na coleta em equipe, os colegas que entraram com ele.
  SELECT array_agg(DISTINCT p.id) INTO v_people FROM (
    SELECT v_operator AS id
    UNION ALL
    SELECT unnest(t.member_ids) FROM public.collection_work_teams t
     WHERE t.operator_session_id = v_session_id AND t.ended_at IS NULL
  ) p WHERE p.id IS NOT NULL;

  SELECT coalesce(jsonb_agg(q.item ORDER BY q.is_current DESC, q.starts_on, q.operator_name), '[]'::jsonb) INTO v_items FROM (
    SELECT jsonb_build_object(
             'id', a.id,
             'operator_id', a.operator_id,
             'operator_name', o.name,
             'kind', a.kind,
             'status', a.status,
             'all_day', f.all_day,
             'starts_on', l.start_local::date,
             'ends_on', CASE WHEN f.all_day THEN (l.end_local - interval '1 day')::date ELSE l.end_local::date END,
             'starts_time', CASE WHEN NOT f.all_day THEN to_char(l.start_local, 'HH24:MI') END,
             'ends_time', CASE WHEN NOT f.all_day THEN to_char(l.end_local, 'HH24:MI') END,
             'days', a.days,
             'current', l.start_local::date <= l.today AND (l.end_local - interval '1 second')::date >= l.today,
             'today', l.today
           ) AS item,
           (l.start_local::date <= l.today AND (l.end_local - interval '1 second')::date >= l.today) AS is_current,
           l.start_local::date AS starts_on,
           o.name AS operator_name
      FROM public.cap_absences a
      JOIN public.cap_settings c ON c.sector_id = a.sector_id
      JOIN public.operators o ON o.id = a.operator_id
      CROSS JOIN LATERAL (SELECT coalesce(nullif(c.timezone, ''), 'America/Sao_Paulo') AS tz) z
      CROSS JOIN LATERAL (
        SELECT lower(a.period) AT TIME ZONE z.tz AS start_local,
               upper(a.period) AT TIME ZONE z.tz AS end_local,
               (now() AT TIME ZONE z.tz)::date AS today
      ) l
      CROSS JOIN LATERAL (SELECT l.start_local::time = time '00:00' AND l.end_local::time = time '00:00' AS all_day) f
     WHERE a.operator_id = ANY (v_people)
       AND c.show_own_absences_in_collection
       AND a.status <> 'cancelada'
       AND (a.status = 'confirmada' OR (c.collection_notice->>'include_previa')::boolean)
       AND (c.collection_notice->'kinds') ? a.kind
       AND (l.end_local - interval '1 second')::date >= l.today - (c.collection_notice->>'days_back')::numeric::integer
       AND l.start_local::date <= l.today + (c.collection_notice->>'days_ahead')::numeric::integer
     ORDER BY is_current DESC, starts_on, operator_name
     LIMIT 12
  ) q;

  RETURN jsonb_build_object('success', true, 'items', v_items);
END
$function$;

REVOKE ALL ON FUNCTION public.get_operator_collection_notices_v1(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_operator_collection_notices_v1(text) TO anon, authenticated;
