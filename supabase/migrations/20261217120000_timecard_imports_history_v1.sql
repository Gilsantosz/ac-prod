-- Cartão de ponto e banco de horas salvos no sistema (página Ausências).
-- Cada carga vira um registro do setor. A carga nova vira a atual; a anterior sai da visão atual e vai para o
-- histórico, guardando só o que foi consolidado (totais do rodapé, banco de horas e os dias com ocorrência):
-- as marcações dia a dia da carga anterior são apagadas do banco. Os PDFs nunca são guardados.
-- Acesso só pelas funções abaixo, com a mesma permissão do "Registrar ausência" no setor ativo.
CREATE TABLE public.hr_timecard_imports (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 sector_id uuid NOT NULL REFERENCES public.sectors(id),
 request_id uuid NOT NULL,
 kind text NOT NULL CHECK (kind IN ('cartao','banco','misto')),
 period_from date, period_to date,
 employees integer NOT NULL CHECK (employees BETWEEN 1 AND 5000),
 files jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(files)='array'),
 summary jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(summary)='object'),
 payload jsonb NOT NULL CHECK (jsonb_typeof(payload)='object'),
 compact jsonb CHECK (compact IS NULL OR jsonb_typeof(compact)='object'),
 state jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(state)='object'),
 status text NOT NULL DEFAULT 'current' CHECK (status IN ('current','archived')),
 created_by uuid REFERENCES public.profiles(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 archived_at timestamptz,
 UNIQUE (created_by, request_id)
);
CREATE UNIQUE INDEX hr_timecard_imports_one_current ON public.hr_timecard_imports(sector_id) WHERE status='current';
CREATE INDEX hr_timecard_imports_sector_created ON public.hr_timecard_imports(sector_id, created_at DESC);
ALTER TABLE public.hr_timecard_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.hr_timecard_imports FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.timecard_sector() RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid := private.ws_requested_sector(); perms jsonb;
BEGIN
 perms := private.hr_permissions(s);
 IF NOT (coalesce((perms->>'manage_hr_records')::boolean,false) OR coalesce((perms->>'manage_schedules')::boolean,false)) THEN
  RAISE EXCEPTION 'HR_COMMAND_DENIED' USING ERRCODE='42501';
 END IF;
 RETURN s;
END $$;
REVOKE ALL ON FUNCTION private.timecard_sector() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.save_timecard_import_v1(p_request_id uuid, p_kind text, p_period_from date, p_period_to date, p_employees integer,
 p_files jsonb, p_summary jsonb, p_payload jsonb, p_compact jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid := private.timecard_sector(); found_id uuid; archived uuid; new_id uuid;
BEGIN
 IF p_request_id IS NULL OR p_payload IS NULL OR octet_length(p_payload::text) > 8388608 OR octet_length(coalesce(p_compact,'{}')::text) > 4194304
  OR octet_length(coalesce(p_summary,'{}')::text) > 65536 OR octet_length(coalesce(p_files,'[]')::text) > 262144 THEN
  RAISE EXCEPTION 'TIMECARD_INVALID' USING ERRCODE='22023';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('timecard/' || s, 0));
 SELECT id INTO found_id FROM public.hr_timecard_imports WHERE created_by = auth.uid() AND request_id = p_request_id;
 IF found_id IS NOT NULL THEN RETURN jsonb_build_object('id', found_id, 'replay', true); END IF;
 UPDATE public.hr_timecard_imports SET status = 'archived', archived_at = now(), payload = coalesce(compact, payload), compact = NULL
  WHERE sector_id = s AND status = 'current' RETURNING id INTO archived;
 INSERT INTO public.hr_timecard_imports(sector_id, request_id, kind, period_from, period_to, employees, files, summary, payload, compact, created_by)
  VALUES (s, p_request_id, p_kind, p_period_from, p_period_to, p_employees, coalesce(p_files,'[]'), coalesce(p_summary,'{}'), p_payload, p_compact, auth.uid())
  RETURNING id INTO new_id;
 RETURN jsonb_build_object('id', new_id, 'archived_id', archived, 'replay', false);
END $$;

CREATE FUNCTION public.get_timecard_imports_v1(p_import_id uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid := private.timecard_sector(); chosen public.hr_timecard_imports%ROWTYPE;
BEGIN
 SELECT * INTO chosen FROM public.hr_timecard_imports
  WHERE sector_id = s AND (CASE WHEN p_import_id IS NULL THEN status = 'current' ELSE id = p_import_id END);
 RETURN jsonb_build_object('sector_id', s,
  'imports', coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'kind', i.kind, 'period_from', i.period_from, 'period_to', i.period_to,
     'employees', i.employees, 'files', i.files, 'summary', i.summary, 'status', i.status, 'created_at', i.created_at, 'archived_at', i.archived_at,
     'created_by_name', p.name) ORDER BY i.created_at DESC)
   FROM (SELECT * FROM public.hr_timecard_imports WHERE sector_id = s ORDER BY created_at DESC LIMIT 200) i
   LEFT JOIN public.profiles p ON p.id = i.created_by), '[]'::jsonb),
  'selected', CASE WHEN chosen.id IS NULL THEN NULL ELSE jsonb_build_object('id', chosen.id, 'status', chosen.status, 'kind', chosen.kind,
   'created_at', chosen.created_at, 'archived_at', chosen.archived_at, 'payload', chosen.payload, 'state', chosen.state) END);
END $$;

CREATE FUNCTION public.update_timecard_import_state_v1(p_import_id uuid, p_state jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s uuid := private.timecard_sector(); merged jsonb;
BEGIN
 IF p_import_id IS NULL OR p_state IS NULL OR jsonb_typeof(p_state) <> 'object' OR octet_length(p_state::text) > 1048576 THEN
  RAISE EXCEPTION 'TIMECARD_INVALID' USING ERRCODE='22023';
 END IF;
 UPDATE public.hr_timecard_imports SET state = state || p_state WHERE id = p_import_id AND sector_id = s RETURNING state INTO merged;
 IF merged IS NULL THEN RAISE EXCEPTION 'TIMECARD_NOT_FOUND' USING ERRCODE='P0002'; END IF;
 RETURN jsonb_build_object('id', p_import_id, 'state', merged);
END $$;

REVOKE ALL ON FUNCTION public.save_timecard_import_v1(uuid,text,date,date,integer,jsonb,jsonb,jsonb,jsonb) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_timecard_imports_v1(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_timecard_import_state_v1(uuid,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_timecard_import_v1(uuid,text,date,date,integer,jsonb,jsonb,jsonb,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_timecard_imports_v1(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_timecard_import_state_v1(uuid,jsonb) TO authenticated;
