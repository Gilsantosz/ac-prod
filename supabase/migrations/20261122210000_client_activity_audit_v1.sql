-- Confirmed, idempotent browser audit and scoped session presence.
-- Existing audit history is left intact. Identity is resolved on the server.
BEGIN;
CREATE TABLE private.browser_activity_sessions_v1 (
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  tab_id uuid NOT NULL,
  sector_id uuid NOT NULL REFERENCES public.sectors(id) ON DELETE CASCADE,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  last_activity_at timestamptz,
  page text,
  ended_at timestamptz,
  PRIMARY KEY(user_id, session_id, tab_id, sector_id)
);
ALTER TABLE private.browser_activity_sessions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.browser_activity_sessions_v1 FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX browser_activity_recent_v1 ON private.browser_activity_sessions_v1(sector_id,last_seen_at DESC) WHERE ended_at IS NULL;

CREATE FUNCTION public.record_client_activity_v1(p_event jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
  actor uuid := auth.uid();
  selected uuid := private.ws_requested_sector();
  session_key text := nullif(auth.jwt()->>'session_id','');
  event_id uuid := (p_event->>'id')::uuid;
  tab uuid := (p_event->>'tab_id')::uuid;
  action_name text := p_event->>'action';
  event_at timestamptz := least(coalesce((p_event->>'created_at')::timestamptz,now()),now());
  profile public.profiles%rowtype;
BEGIN
  IF actor IS NULL OR selected IS NULL OR session_key IS NULL THEN RAISE EXCEPTION 'Sessão e setor obrigatórios' USING errcode='42501'; END IF;
  SELECT * INTO profile FROM public.profiles WHERE id=actor AND active IS TRUE;
  IF NOT FOUND OR NOT coalesce(private.sector_can_read(selected),false) THEN RAISE EXCEPTION 'Acesso negado' USING errcode='42501'; END IF;
  IF event_id IS NULL OR tab IS NULL OR nullif(action_name,'') IS NULL OR length(action_name)>100 OR octet_length(p_event::text)>65536 THEN
    RAISE EXCEPTION 'Evento de auditoria inválido' USING errcode='22023';
  END IF;
  IF action_name <> 'presence' THEN
    -- A retry can acknowledge only this account's event in this same sector.
    IF EXISTS(SELECT 1 FROM public.system_audit_logs WHERE id=event_id) THEN
      IF NOT EXISTS(SELECT 1 FROM public.system_audit_logs l JOIN private.ws_ownership o ON o.relation_name='system_audit_logs' AND o.resource_id=l.id::text
                    WHERE l.id=event_id AND l.user_id=actor AND o.sector_id=selected AND l.action=action_name) THEN
        RAISE EXCEPTION 'Conflito de evento' USING errcode='42501';
      END IF;
      RETURN jsonb_build_object('id',event_id,'confirmed',true);
    END IF;
    INSERT INTO public.system_audit_logs(id,user_id,user_name,user_email,user_role,action,entity,entity_id,entity_label,page,route,method,old_value,new_value,metadata,user_agent,session_id,success,error_message,created_at)
    VALUES(event_id,actor,coalesce(nullif(profile.name,''),profile.email),profile.email,profile.role,action_name,
      left(p_event->>'entity',200),left(p_event->>'entity_id',500),left(p_event->>'entity_label',500),left(p_event->>'page',500),left(p_event->>'route',500),'frontend',
      p_event->'old_value',p_event->'new_value',coalesce(p_event->'metadata','{}'::jsonb)||jsonb_build_object('received_at',now(),'tab_id',tab,'origin_session_id',p_event->>'session_id'),
      left(p_event->>'user_agent',1000),CASE WHEN p_event->>'session_id'=session_key THEN session_key ELSE NULL END,coalesce((p_event->>'success')::boolean,true),left(p_event->>'error_message',2000),event_at)
    ON CONFLICT(id) DO NOTHING;
    INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
      VALUES('system_audit_logs',event_id::text,selected,'request') ON CONFLICT DO NOTHING;
    IF NOT EXISTS(SELECT 1 FROM public.system_audit_logs l JOIN private.ws_ownership o ON o.relation_name='system_audit_logs' AND o.resource_id=l.id::text
                  WHERE l.id=event_id AND l.user_id=actor AND o.sector_id=selected AND l.action=action_name) THEN
      RAISE EXCEPTION 'Conflito de evento' USING errcode='42501';
    END IF;
  END IF;
  -- Presence is never replayed from the durable event queue. Historical retries
  -- cannot turn an offline session into an online one or replace its last page.
  IF action_name='presence' THEN
    INSERT INTO private.browser_activity_sessions_v1(user_id,session_id,tab_id,sector_id,page,last_activity_at)
      VALUES(actor,session_key,tab,selected,left(p_event->>'page',500),nullif(p_event->>'last_activity_at','')::timestamptz)
    ON CONFLICT(user_id,session_id,tab_id,sector_id) DO UPDATE SET
      last_seen_at=now(),page=excluded.page,last_activity_at=excluded.last_activity_at,ended_at=NULL
      WHERE private.browser_activity_sessions_v1.ended_at IS NULL;
  ELSIF action_name='logout' AND p_event->>'session_id'=session_key THEN
    UPDATE private.browser_activity_sessions_v1 SET ended_at=now()
      WHERE user_id=actor AND session_id=session_key;
  END IF;
  RETURN jsonb_build_object('id',event_id,'confirmed',true);
END; $fn$;
REVOKE ALL ON FUNCTION public.record_client_activity_v1(jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.record_client_activity_v1(jsonb) TO authenticated;

CREATE FUNCTION public.list_recent_browser_activity_v1() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE selected uuid:=private.ws_requested_sector(); result jsonb;
BEGIN
  IF selected IS NULL OR auth.uid() IS NULL OR NOT coalesce(public.get_my_role() IN ('admin','manager') OR public.has_permission('view_audit_logs'),false) THEN
    RAISE EXCEPTION 'Acesso negado' USING errcode='42501';
  END IF;
  SELECT coalesce(jsonb_agg(row),'[]'::jsonb) INTO result FROM (
    SELECT s.user_id,p.name user_name,p.email user_email,s.page,s.last_seen_at,s.last_activity_at
    FROM private.browser_activity_sessions_v1 s JOIN public.profiles p ON p.id=s.user_id AND p.active IS TRUE
    WHERE s.sector_id=selected AND s.ended_at IS NULL AND s.last_seen_at>now()-interval '2 minutes'
    ORDER BY s.last_seen_at DESC LIMIT 100
  ) row;
  RETURN result;
END; $fn$;
REVOKE ALL ON FUNCTION public.list_recent_browser_activity_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.list_recent_browser_activity_v1() TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
