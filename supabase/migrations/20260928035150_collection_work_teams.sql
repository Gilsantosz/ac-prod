-- Immutable crew per operational session. Existing scan/queue/projector writers
-- keep their operator_session_id; no writes or extra RPCs on the scan fast path.
BEGIN;
SET LOCAL lock_timeout='2s';
SET LOCAL statement_timeout='30s';

CREATE INDEX IF NOT EXISTS idx_manual_production_team_entry ON public.manual_production_records(production_entry_id,created_at,id);

CREATE TABLE public.collection_work_teams (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 operator_session_id uuid NOT NULL UNIQUE REFERENCES public.operator_sessions(id) ON DELETE RESTRICT,
 leader_operator_id uuid NOT NULL REFERENCES public.operators(id) ON DELETE RESTRICT,
 member_ids uuid[] NOT NULL CHECK(cardinality(member_ids) BETWEEN 2 AND 20),
 members jsonb NOT NULL CHECK(jsonb_typeof(members)='array' AND jsonb_array_length(members) BETWEEN 2 AND 20),
 cell_id uuid REFERENCES public.cells(id), machine_id uuid REFERENCES public.production_machines(id),
 cell_name text, machine_name text, shift text,
 started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL, session_cap timestamptz NOT NULL, ended_at timestamptz, end_reason text,
 created_by uuid NOT NULL REFERENCES public.profiles(id)
);
CREATE INDEX collection_work_teams_cell_idx ON public.collection_work_teams(cell_id,started_at);
CREATE INDEX collection_work_teams_leader_idx ON public.collection_work_teams(leader_operator_id);
CREATE INDEX collection_work_teams_machine_idx ON public.collection_work_teams(machine_id);
CREATE INDEX collection_work_teams_creator_idx ON public.collection_work_teams(created_by);
CREATE INDEX collection_work_teams_members_idx ON public.collection_work_teams USING gin(member_ids);
ALTER TABLE public.collection_work_teams ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.collection_work_teams FROM PUBLIC,anon,authenticated;
GRANT SELECT ON public.collection_work_teams TO authenticated;
GRANT ALL ON public.collection_work_teams TO service_role;
CREATE POLICY collection_work_teams_read ON public.collection_work_teams FOR SELECT TO authenticated
 USING (EXISTS(SELECT 1 FROM public.profiles p WHERE p.id=(SELECT auth.uid()) AND p.active IS TRUE)
   AND ((cell_id IS NULL AND created_by=(SELECT auth.uid())) OR public.profile_can_access_cell(cell_name)));

-- Serialized only at login/context changes, never for an individual reading.
CREATE FUNCTION private.guard_collection_team_session_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE crew public.collection_work_teams%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('acprod:collection-team-login:v1',0));
 IF EXISTS(SELECT 1 FROM public.collection_work_teams t
    WHERE t.operator_session_id<>NEW.id AND NEW.operator_id=ANY(t.member_ids)
      AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()) THEN
   RAISE EXCEPTION 'Este operador já participa de outra equipe ativa. Encerre a sessão anterior.' USING ERRCODE='P0001';
 END IF;
 IF TG_OP='INSERT' THEN RETURN NEW; END IF;
 SELECT * INTO crew FROM public.collection_work_teams WHERE operator_session_id=NEW.id;
 IF crew.id IS NULL THEN RETURN NEW; END IF;
 IF crew.cell_id IS NULL AND NEW.cell_id IS NULL THEN RETURN NEW; END IF;
 IF crew.cell_id IS NOT NULL AND (NEW.cell_id IS DISTINCT FROM crew.cell_id OR NEW.machine_id IS DISTINCT FROM crew.machine_id) THEN
   RAISE EXCEPTION 'O posto desta equipe está fixo. Use Trocar equipe para iniciar outra sessão.' USING ERRCODE='P0001';
 END IF;
 IF NOT public.profile_can_access_cell(NEW.cell_name_snapshot) THEN
   RAISE EXCEPTION 'Sem autorização para o setor desta equipe.' USING ERRCODE='42501';
 END IF;
 IF NEW.machine_id IS NULL OR NOT EXISTS(SELECT 1 FROM public.production_machines m JOIN public.cells c
    ON lower(btrim(m.cell_name))=lower(btrim(c.name))
    WHERE m.id=NEW.machine_id AND c.id=NEW.cell_id AND m.active AND c.active AND m.allows_normal_production) THEN
   RAISE EXCEPTION 'Selecione uma máquina ativa na célula autorizada à equipe.' USING ERRCODE='P0001';
 END IF;
 IF EXISTS(SELECT 1 FROM unnest(crew.member_ids) ids(id)
    WHERE NOT EXISTS(SELECT 1 FROM public.operators o WHERE o.id=ids.id AND o.active AND coalesce(o.login_enabled,true) AND o.deactivated_at IS NULL)
       OR NOT EXISTS(SELECT 1 FROM public.operator_cell_assignments a WHERE a.operator_id=ids.id AND a.cell_id=NEW.cell_id
          AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
       OR (EXISTS(SELECT 1 FROM public.operator_machine_assignments a WHERE a.operator_id=ids.id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
           AND NOT EXISTS(SELECT 1 FROM public.operator_machine_assignments a WHERE a.operator_id=ids.id AND a.machine_id=NEW.machine_id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())))) THEN
   RAISE EXCEPTION 'Um integrante não está ativo ou não tem autorização para esta célula/máquina.' USING ERRCODE='P0001';
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER guard_collection_team_session_insert BEFORE INSERT ON public.operator_sessions
 FOR EACH ROW EXECUTE FUNCTION private.guard_collection_team_session_v1();
CREATE TRIGGER guard_collection_team_session_context BEFORE UPDATE OF cell_id,machine_id ON public.operator_sessions
 FOR EACH ROW EXECUTE FUNCTION private.guard_collection_team_session_v1();

CREATE FUNCTION private.sync_collection_team_session_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 UPDATE public.collection_work_teams SET
  cell_id=NEW.cell_id,machine_id=NEW.machine_id,cell_name=NEW.cell_name_snapshot,machine_name=NEW.machine_name_snapshot,
  expires_at=NEW.expires_at,ended_at=coalesce(NEW.revoked_at,NEW.ended_at),
  end_reason=CASE WHEN NEW.revoked_at IS NOT NULL THEN 'revoked' ELSE NEW.end_reason END
 WHERE operator_session_id=NEW.id;
 IF FOUND AND (OLD.cell_id IS DISTINCT FROM NEW.cell_id OR OLD.machine_id IS DISTINCT FROM NEW.machine_id
    OR OLD.ended_at IS DISTINCT FROM NEW.ended_at OR OLD.revoked_at IS DISTINCT FROM NEW.revoked_at) THEN
   INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,session_id,success,metadata)
   SELECT NEW.auth_user_id,'collection_team_context_or_end','collection_work_teams',t.id::text,NEW.id::text,true,
     jsonb_build_object('member_ids',t.member_ids,'cell_id',NEW.cell_id,'machine_id',NEW.machine_id,'ended_at',t.ended_at,'end_reason',t.end_reason)
   FROM public.collection_work_teams t WHERE t.operator_session_id=NEW.id;
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER sync_collection_team_session AFTER UPDATE OF cell_id,machine_id,expires_at,ended_at,revoked_at ON public.operator_sessions
 FOR EACH ROW EXECUTE FUNCTION private.sync_collection_team_session_v1();
REVOKE ALL ON FUNCTION private.guard_collection_team_session_v1(),private.sync_collection_team_session_v1() FROM PUBLIC,anon,authenticated;

-- Heartbeats may not extend a crew past its shortest member window. This is
-- checked at session renewal, not per scan. Deactivation closes teams promptly.
CREATE FUNCTION private.guard_collection_team_lifetime_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE crew public.collection_work_teams%ROWTYPE;
BEGIN
 SELECT * INTO crew FROM public.collection_work_teams WHERE operator_session_id=NEW.id;
 IF crew.id IS NULL THEN RETURN NEW; END IF;
 NEW.expires_at:=least(NEW.expires_at,crew.session_cap);
 IF EXISTS(SELECT 1 FROM unnest(crew.member_ids) m(id) WHERE NOT EXISTS(
   SELECT 1 FROM public.operators o WHERE o.id=m.id AND o.active AND coalesce(o.login_enabled,true) AND o.deactivated_at IS NULL))
 OR (NEW.cell_id IS NOT NULL AND EXISTS(SELECT 1 FROM unnest(crew.member_ids) m(id) WHERE NOT EXISTS(
   SELECT 1 FROM public.operator_cell_assignments a WHERE a.operator_id=m.id AND a.cell_id=NEW.cell_id AND a.active
    AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())))) THEN
   NEW.ended_at:=coalesce(NEW.ended_at,clock_timestamp());
   NEW.end_reason:='team_authorization_changed';
   NEW.expires_at:=least(NEW.expires_at,clock_timestamp());
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER guard_collection_team_lifetime BEFORE UPDATE OF expires_at ON public.operator_sessions
 FOR EACH ROW EXECUTE FUNCTION private.guard_collection_team_lifetime_v1();
CREATE FUNCTION private.close_deactivated_operator_teams_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
BEGIN
 IF NEW.active IS FALSE OR NEW.login_enabled IS FALSE OR NEW.deactivated_at IS NOT NULL THEN
   UPDATE public.operator_sessions s SET ended_at=clock_timestamp(),end_reason='team_member_deactivated'
    WHERE s.ended_at IS NULL AND s.id IN(SELECT t.operator_session_id FROM public.collection_work_teams t WHERE NEW.id=ANY(t.member_ids) AND t.ended_at IS NULL);
 END IF;
 RETURN NEW;
END;
$fn$;
CREATE TRIGGER close_deactivated_operator_teams AFTER UPDATE OF active,login_enabled,deactivated_at ON public.operators
 FOR EACH ROW EXECUTE FUNCTION private.close_deactivated_operator_teams_v1();
REVOKE ALL ON FUNCTION private.guard_collection_team_lifetime_v1(),private.close_deactivated_operator_teams_v1() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.operator_team_login_v1(p_login_name text,p_registration text,p_device_id text,p_members jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE
 result jsonb; item jsonb; op public.operators%ROWTYPE; s public.operator_sessions%ROWTYPE;
 ids uuid[]; snapshots jsonb; crew_id uuid; cells_json jsonb; machines_json jsonb;
 login_input text; credential text; fail_login text; reason text; msg text; member_window jsonb; cap timestamptz;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN
   RETURN jsonb_build_object('success',false,'error','Autenticação do sistema expirada ou perfil inativo.');
 END IF;
 IF jsonb_typeof(p_members) IS DISTINCT FROM 'array' OR jsonb_array_length(p_members) NOT BETWEEN 1 AND 19 THEN
   RETURN jsonb_build_object('success',false,'error','Inclua de 1 a 19 colaboradores adicionais.');
 END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(p_members) x WHERE jsonb_typeof(x)<>'object'
   OR length(btrim(coalesce(x->>'login_name',''))) NOT BETWEEN 1 AND 200
   OR length(coalesce(x->>'registration','')) NOT BETWEEN 1 AND 200) THEN
   RETURN jsonb_build_object('success',false,'error','Informe nome/login e matrícula de cada colaborador.');
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('acprod:collection-team-login:v1',0));
 -- Roll back the primary login and old-session closure if ANY teammate fails.
 BEGIN
   result:=public.operator_login_v2(p_login_name,p_registration,p_device_id);
   IF coalesce((result->>'success')::boolean,false) IS NOT TRUE THEN RETURN result; END IF;
   SELECT * INTO STRICT s FROM public.operator_sessions WHERE id=(result->>'session_id')::uuid;
   ids:=ARRAY[s.operator_id]; cap:=s.expires_at;
   snapshots:=jsonb_build_array(jsonb_build_object('operator_id',s.operator_id,'name',result->'operator'->>'name','leader',true));
   FOR item IN SELECT value FROM jsonb_array_elements(p_members) LOOP
     login_input:=lower(btrim(item->>'login_name')); credential:=btrim(item->>'registration');
     fail_login:=login_input;
     IF (SELECT count(*) FROM public.operator_access_attempts a WHERE a.login_name_input=login_input AND NOT a.success
          AND a.created_at>clock_timestamp()-interval '10 minutes')>=5 THEN
       RAISE EXCEPTION 'TEAM_RATE_LIMIT' USING ERRCODE='P0001';
     END IF;
     SELECT * INTO op FROM public.operators o WHERE (lower(btrim(o.login_name))=login_input OR lower(btrim(o.name))=login_input)
       AND o.active AND coalesce(o.login_enabled,true) AND o.deactivated_at IS NULL ORDER BY o.created_at LIMIT 1;
     IF op.id IS NULL OR op.credential_hash IS NULL OR (op.locked_until IS NOT NULL AND op.locked_until>clock_timestamp())
        OR extensions.crypt(credential,op.credential_hash) IS DISTINCT FROM op.credential_hash THEN
       RAISE EXCEPTION 'TEAM_INVALID_CREDENTIALS' USING ERRCODE='P0001';
     END IF;
     IF op.id=ANY(ids) THEN RAISE EXCEPTION 'TEAM_DUPLICATE_MEMBER' USING ERRCODE='P0001'; END IF;
     member_window:=public.resolve_operator_shift_window(op.id,clock_timestamp());
     cap:=least(cap,CASE WHEN coalesce((member_window->>'is_inside_shift')::boolean,false)
       THEN least(clock_timestamp()+interval '8 hours',(member_window->>'shift_ends_at')::timestamptz+interval '30 minutes')
       ELSE clock_timestamp()+interval '1 hour' END);
     ids:=array_append(ids,op.id);
     snapshots:=snapshots||jsonb_build_array(jsonb_build_object('operator_id',op.id,'name',op.name,'leader',false));
   END LOOP;
   fail_login:=NULL;
   IF EXISTS(SELECT 1 FROM public.operator_sessions other WHERE other.id<>s.id AND other.operator_id=ANY(ids)
      AND other.ended_at IS NULL AND other.revoked_at IS NULL AND other.expires_at>clock_timestamp())
      OR EXISTS(SELECT 1 FROM public.collection_work_teams t WHERE t.operator_session_id<>s.id AND t.member_ids&&ids
        AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()) THEN
     RAISE EXCEPTION 'TEAM_MEMBER_BUSY' USING ERRCODE='P0001';
   END IF;
   SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'is_primary',c.id=(result->'operator'->>'primary_cell_id')::uuid) ORDER BY c.name)
   INTO cells_json FROM public.cells c WHERE c.active AND public.profile_can_access_cell(c.name)
     AND NOT EXISTS(SELECT 1 FROM unnest(ids) members(id) WHERE NOT EXISTS(
       SELECT 1 FROM public.operator_cell_assignments a WHERE a.cell_id=c.id AND a.operator_id=members.id AND a.active
         AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())));
   IF cells_json IS NULL THEN RAISE EXCEPTION 'TEAM_NO_COMMON_CELL' USING ERRCODE='P0001'; END IF;
   SELECT jsonb_agg(jsonb_build_object('id',m.id,'name',m.name,'cell_id',c.id,'cell_name',c.name,
       'is_primary',m.id=(result->'operator'->>'primary_machine_id')::uuid,'allows_replacement',m.allows_replacement) ORDER BY c.name,m.name)
   INTO machines_json FROM public.production_machines m JOIN public.cells c ON lower(btrim(c.name))=lower(btrim(m.cell_name))
   WHERE m.active AND m.allows_normal_production AND m.allows_replacement
     AND c.id IN(SELECT (value->>'id')::uuid FROM jsonb_array_elements(cells_json))
     AND NOT EXISTS(SELECT 1 FROM unnest(ids) members(id)
       WHERE EXISTS(SELECT 1 FROM public.operator_machine_assignments a WHERE a.operator_id=members.id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp()))
         AND NOT EXISTS(SELECT 1 FROM public.operator_machine_assignments a WHERE a.operator_id=members.id AND a.machine_id=m.id AND a.active AND a.valid_from<=clock_timestamp() AND (a.valid_until IS NULL OR a.valid_until>clock_timestamp())));
   IF machines_json IS NULL THEN RAISE EXCEPTION 'TEAM_NO_COMMON_MACHINE' USING ERRCODE='P0001'; END IF;
   SELECT array_agg(id ORDER BY id) INTO ids FROM unnest(ids) id;
   UPDATE public.operator_sessions SET expires_at=cap WHERE id=s.id;
   INSERT INTO public.collection_work_teams(operator_session_id,leader_operator_id,member_ids,members,shift,started_at,expires_at,session_cap,created_by)
     VALUES(s.id,s.operator_id,ids,snapshots,s.shift_snapshot,s.started_at,cap,cap,auth.uid()) RETURNING id INTO crew_id;
   INSERT INTO public.system_audit_logs(user_id,user_name,action,entity,entity_id,device_id,session_id,success,metadata)
     VALUES(auth.uid(),result->'operator'->>'name','collection_team_started','collection_work_teams',crew_id::text,p_device_id,s.id::text,true,
       jsonb_build_object('member_ids',to_jsonb(ids),'member_count',cardinality(ids)));
   result:=jsonb_set(result,'{expires_at}',to_jsonb(cap));
   result:=jsonb_set(result,'{operator,cells}',cells_json);
   result:=jsonb_set(result,'{operator,machines}',machines_json);
   RETURN result||jsonb_build_object('team',jsonb_build_object('id',crew_id,'members',snapshots,'member_count',cardinality(ids),'started_at',s.started_at));
 EXCEPTION WHEN SQLSTATE 'P0001' THEN
   GET STACKED DIAGNOSTICS reason=MESSAGE_TEXT;
   IF reason NOT LIKE 'TEAM_%' THEN RAISE; END IF;
   IF fail_login IS NOT NULL THEN
     INSERT INTO public.operator_access_attempts(login_name_input,success,failure_reason,device_id)
       VALUES(fail_login,false,reason,p_device_id);
   END IF;
   msg:=CASE reason
     WHEN 'TEAM_RATE_LIMIT' THEN 'Muitas tentativas para um integrante. Aguarde 10 minutos.'
     WHEN 'TEAM_INVALID_CREDENTIALS' THEN 'Confira o nome/login e a matrícula de cada integrante ativo.'
     WHEN 'TEAM_DUPLICATE_MEMBER' THEN 'O mesmo operador não pode aparecer duas vezes na equipe.'
     WHEN 'TEAM_MEMBER_BUSY' THEN 'Um integrante já tem sessão ativa. Encerre a sessão anterior antes de formar a equipe.'
     WHEN 'TEAM_NO_COMMON_CELL' THEN 'Os integrantes não têm uma célula autorizada em comum.'
     WHEN 'TEAM_NO_COMMON_MACHINE' THEN 'Os integrantes não têm uma máquina autorizada em comum.' END;
   RETURN jsonb_build_object('success',false,'reason_code',reason,'error',msg);
 END;
END;
$fn$;
REVOKE ALL ON FUNCTION public.operator_team_login_v1(text,text,text,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.operator_team_login_v1(text,text,text,jsonb) TO authenticated;

-- Return the canonical roster at the confirmed workstation (not browser-supplied names).
CREATE FUNCTION public.set_collection_team_context_v1(p_session_token text,p_cell_id uuid,p_machine_id uuid,p_station_name text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; crew public.collection_work_teams%ROWTYPE;
BEGIN
 SELECT t.* INTO crew FROM public.collection_work_teams t JOIN public.operator_sessions s ON s.id=t.operator_session_id
  WHERE s.token_hash=encode(extensions.digest(coalesce(p_session_token,''),'sha256'),'hex') AND s.auth_user_id=auth.uid()
   AND s.ended_at IS NULL AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp();
 IF crew.id IS NULL THEN RAISE EXCEPTION 'Sessão da equipe inválida ou expirada.' USING ERRCODE='42501'; END IF;
 result:=public.set_operator_session_context(p_session_token,p_cell_id,p_machine_id,p_station_name);
 IF (result->>'success')::boolean IS NOT TRUE THEN RETURN result; END IF;
 SELECT * INTO crew FROM public.collection_work_teams WHERE id=crew.id;
 RETURN result||jsonb_build_object('team',jsonb_build_object('id',crew.id,'members',crew.members,'member_count',cardinality(crew.member_ids),
   'started_at',crew.started_at,'cell_id',crew.cell_id,'machine_id',crew.machine_id));
END;
$fn$;
REVOKE ALL ON FUNCTION public.set_collection_team_context_v1(text,uuid,uuid,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.set_collection_team_context_v1(text,uuid,uuid,text) TO authenticated;

CREATE FUNCTION public.heartbeat_collection_team_v1(p_session_token text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $fn$
DECLARE result jsonb; session_row public.operator_sessions%ROWTYPE;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE) THEN
   RETURN jsonb_build_object('success',false,'error','Perfil inativo.');
 END IF;
 result:=public.heartbeat_operator_session(p_session_token);
 SELECT s.* INTO session_row FROM public.operator_sessions s JOIN public.collection_work_teams t ON t.operator_session_id=s.id
  WHERE s.token_hash=encode(extensions.digest(coalesce(p_session_token,''),'sha256'),'hex') AND s.auth_user_id=auth.uid();
 IF session_row.id IS NULL OR session_row.ended_at IS NOT NULL OR session_row.revoked_at IS NOT NULL OR session_row.expires_at<=clock_timestamp() THEN
   RETURN jsonb_build_object('success',false,'error','Sessão da equipe encerrada ou expirada.');
 END IF;
 RETURN result||jsonb_build_object('expires_at',session_row.expires_at);
END;
$fn$;
REVOKE ALL ON FUNCTION public.heartbeat_collection_team_v1(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_collection_team_v1(text) TO authenticated;

-- Helper is pure and never invents a physical conversion from piece counts.
CREATE FUNCTION public.gamification_quantity_v1(p public.production_entries) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $fn$
 WITH raw AS(SELECT CASE lower(btrim(coalesce(nullif(p.metric_unit,''),p.unit_of_measure,'pieces')))
   WHEN 'sheets' THEN 'sheets' WHEN 'chapas' THEN 'sheets' WHEN 'chapa' THEN 'sheets' WHEN 'sheet' THEN 'sheets'
   WHEN 'meters' THEN 'meters' WHEN 'metros' THEN 'meters' WHEN 'metro' THEN 'meters' WHEN 'linear_meters' THEN 'meters' WHEN 'metros_lineares' THEN 'meters' WHEN 'm' THEN 'meters'
   WHEN 'covers' THEN 'covers' WHEN 'capas' THEN 'covers' WHEN 'capa' THEN 'covers'
   ELSE 'pieces' END AS unit), measured AS(SELECT unit, CASE unit WHEN 'sheets' THEN p.sheet_count WHEN 'meters' THEN p.edge_meters WHEN 'covers' THEN p.covers_quantity ELSE p.pieces_quantity END AS qty FROM raw)
 SELECT jsonb_build_object('unit',CASE WHEN unit IN('sheets','meters') AND coalesce(qty,0)<=0 THEN 'pieces' ELSE unit END,
   'quantity',CASE WHEN qty>0 THEN qty WHEN unit IN('sheets','meters') AND p.pieces_quantity>0 THEN p.pieces_quantity ELSE p.produced END) FROM measured;
$fn$;
REVOKE ALL ON FUNCTION public.gamification_quantity_v1(public.production_entries) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.gamification_quantity_v1(public.production_entries) TO authenticated;

CREATE FUNCTION public.get_gamification_production_v1(p_from date,p_to date) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog SET statement_timeout='8s' AS $fn$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=auth.uid() AND active IS TRUE)
   OR NOT coalesce(public.has_permission('view_dashboards'),false) THEN
   RAISE EXCEPTION 'Sem autorização para visualizar a Gamificação.' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<=p_from OR p_to-p_from>31 THEN
   RAISE EXCEPTION 'Selecione um mês válido (até 31 dias).' USING ERRCODE='22023';
 END IF;
 -- production_entries is the only quantitative ledger; scans are joined for
 -- attribution, never UNIONed into its quantities. All reads keep existing RLS.
 WITH facts AS MATERIALIZED (
  SELECT p.id,p.cell,p.shift,p.date,p.created_at,q->>'unit' AS unit,(q->>'quantity')::numeric AS quantity,
   coalesce(t.member_ids,CASE WHEN p.operator_id IS NOT NULL THEN ARRAY[p.operator_id] ELSE '{}'::uuid[] END) AS member_ids,
   coalesce(t.members,CASE WHEN p.operator_id IS NOT NULL THEN jsonb_build_array(jsonb_build_object('operator_id',p.operator_id,'name',coalesce(nullif(p.operator_name_snapshot,''),nullif(p.operator,''),'Operador identificado'))) ELSE '[]'::jsonb END) AS members,
   t.id AS team_id
  FROM public.production_entries p
  CROSS JOIN LATERAL public.gamification_quantity_v1(p) q
  LEFT JOIN public.production_collection_events e ON e.client_event_id=p.client_event_id
  LEFT JOIN LATERAL (SELECT r.metadata FROM public.manual_production_records r WHERE r.production_entry_id=p.id ORDER BY r.created_at,r.id LIMIT 1) m ON true
  LEFT JOIN public.collection_work_teams t ON t.operator_session_id=coalesce(e.operator_session_id,CASE WHEN coalesce(m.metadata->>'operator_session_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN (m.metadata->>'operator_session_id')::uuid END)
    AND lower(btrim(t.cell_name))=lower(btrim(p.cell)) AND t.leader_operator_id=p.operator_id
  WHERE p.date>=p_from AND p.date<p_to AND coalesce(p.approval_status,'valid') IN('','valid')
 ), grouped AS (
  SELECT lower(regexp_replace(btrim(cell),'\s+',' ','g')) AS cell_key,min(cell) AS cell,unit,member_ids,
    (jsonb_agg(members ORDER BY created_at DESC,id DESC))->0 AS members,
    sum(quantity) AS quantity,count(*) AS entry_count,min(date) AS first_date,max(date) AS last_date,
    count(DISTINCT team_id) AS sessions
  FROM facts GROUP BY lower(regexp_replace(btrim(cell),'\s+',' ','g')),unit,member_ids
 )
 SELECT jsonb_build_object('groups',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.cell,g.unit,g.member_ids) FROM grouped g),'[]'::jsonb),
   'active_teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'cell',t.cell_name,'machine',t.machine_name,'members',t.members,'shift',t.shift,'started_at',t.started_at,'expires_at',t.expires_at) ORDER BY t.cell_name,t.started_at)
      FROM public.collection_work_teams t WHERE t.cell_id IS NOT NULL AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()),'[]'::jsonb),
   'from',p_from,'to',p_to,'generated_at',clock_timestamp(),'attribution_policy','equal_share_v1') INTO result;
 RETURN result;
END;
$fn$;
REVOKE ALL ON FUNCTION public.get_gamification_production_v1(date,date) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_gamification_production_v1(date,date) TO authenticated;

-- Batch enrichment only for displayed history pages (max 100 event identifiers).
CREATE FUNCTION public.get_collection_event_teams_v1(p_event_ids text[]) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $fn$
 SELECT coalesce(jsonb_object_agg(e.client_event_id,jsonb_build_object('id',t.id,'members',t.members,'member_count',cardinality(t.member_ids))),'{}'::jsonb)
 FROM public.production_collection_events e JOIN public.collection_work_teams t ON t.operator_session_id=e.operator_session_id
 WHERE auth.uid() IS NOT NULL AND e.client_event_id=ANY(p_event_ids[1:100]) AND cardinality(p_event_ids)<=100;
$fn$;
REVOKE ALL ON FUNCTION public.get_collection_event_teams_v1(text[]) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_collection_event_teams_v1(text[]) TO authenticated;
CREATE FUNCTION public.get_collection_teams_release_v1() RETURNS jsonb LANGUAGE sql STABLE SET search_path=pg_catalog AS $fn$
 SELECT jsonb_build_object('ready',true,'release_version','20260928_collection_teams_v1');
$fn$;
REVOKE ALL ON FUNCTION public.get_collection_teams_release_v1() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_collection_teams_release_v1() TO anon,authenticated,service_role;
COMMENT ON TABLE public.collection_work_teams IS 'Composição imutável por sessão; identifica participação, não concede permissões nem multiplica produção.';
NOTIFY pgrst,'reload schema';
COMMIT;
