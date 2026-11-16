BEGIN;

-- Separate private ledger: existing email/Telegram channel checks and policies stay intact.
CREATE TABLE private.whatsapp_report_schedules (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor_id uuid NOT NULL REFERENCES public.profiles(id),
 sector_id uuid NOT NULL REFERENCES public.sectors(id), config jsonb NOT NULL,
 version integer NOT NULL DEFAULT 1, enabled boolean NOT NULL DEFAULT false,
 next_run_at timestamptz, completed_at timestamptz, deleted_at timestamptz,
 last_run_at timestamptz, last_status text, last_error text,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK(config->>'reportType' IN('daily_production','production_goals','production_alerts','lot_progress')),
 CHECK(config->>'frequency' IN('once','daily','weekly')),
 CHECK(config->>'dateMode' IN('current_day','previous_day')),
 CHECK(config->>'timezone'='America/Sao_Paulo')
);
CREATE INDEX whatsapp_schedule_due ON private.whatsapp_report_schedules(next_run_at) WHERE enabled AND deleted_at IS NULL;
CREATE INDEX whatsapp_schedule_owner ON private.whatsapp_report_schedules(actor_id,sector_id);
CREATE TABLE private.whatsapp_report_runs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), schedule_id uuid NOT NULL REFERENCES private.whatsapp_report_schedules(id),
 parent_id uuid REFERENCES private.whatsapp_report_runs(id), target_key text NOT NULL DEFAULT 'occurrence',
 actor_id uuid NOT NULL, sector_id uuid NOT NULL, schedule_version integer NOT NULL,
 scheduled_for timestamptz NOT NULL, config jsonb NOT NULL, target jsonb, targets jsonb,
 draft jsonb, snapshot_hash text,
 status text NOT NULL DEFAULT 'preparing' CHECK(status IN('preparing','queued','sending','sent','unknown','blocked','expired','skipped','cancelled','partial','failed')),
 error text, lock_token uuid, locked_until timestamptz, next_retry_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(schedule_id,scheduled_for,target_key)
);
CREATE INDEX whatsapp_run_pending ON private.whatsapp_report_runs(next_retry_at,locked_until) WHERE status IN('preparing','queued','sending');
CREATE INDEX whatsapp_run_parent ON private.whatsapp_report_runs(parent_id);
ALTER TABLE private.whatsapp_report_schedules ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.whatsapp_report_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.whatsapp_report_schedules,private.whatsapp_report_runs FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.whatsapp_schedule_json(s private.whatsapp_report_schedules) RETURNS jsonb
LANGUAGE sql STABLE SET search_path=pg_catalog AS $$
 SELECT s.config || jsonb_build_object('id',s.id,'version',s.version,'enabled',s.enabled,
 'nextRunAt',s.next_run_at,'lastRunAt',s.last_run_at,'lastStatus',s.last_status,'lastError',s.last_error)
$$;

CREATE FUNCTION private.whatsapp_next_run(c jsonb, after_time timestamptz) RETURNS timestamptz
LANGUAGE plpgsql STABLE SET search_path=pg_catalog AS $$
DECLARE day date; candidate timestamptz; i integer;
BEGIN
 IF c->>'timeLocal' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN RAISE EXCEPTION 'REPORT_TIME_INVALID'; END IF;
 IF c->>'frequency'='once' THEN
  IF c->>'runDate' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN RAISE EXCEPTION 'REPORT_DATE_INVALID'; END IF;
  candidate:=((c->>'runDate')::date+(c->>'timeLocal')::time) AT TIME ZONE 'America/Sao_Paulo';
  RETURN CASE WHEN candidate>after_time THEN candidate ELSE NULL END;
 END IF;
 day:=(after_time AT TIME ZONE 'America/Sao_Paulo')::date;
 FOR i IN 0..370 LOOP
  IF c->>'frequency'<>'weekly' OR c->'daysOfWeek' @> to_jsonb(ARRAY[extract(dow FROM day)::integer]) THEN
   candidate:=(day+(c->>'timeLocal')::time) AT TIME ZONE 'America/Sao_Paulo';
   IF candidate>after_time THEN RETURN candidate; END IF;
  END IF;
  day:=day+1;
 END LOOP;
 RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID';
END $$;

CREATE FUNCTION private.whatsapp_report_targets(p_actor uuid,p_sector uuid,c jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE members jsonb; member jsonb; result jsonb:='[]'; allowed text[]; selected text[];
 target_id uuid; target_kind text; target_name text; phone text;
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 selected:=ARRAY(SELECT jsonb_array_elements_text(c->'cells'));
 IF EXISTS(SELECT 1 FROM unnest(selected) cell WHERE NOT private.telegram_cells_allowed(p_actor,ARRAY[cell])
  OR NOT EXISTS(SELECT 1 FROM public.cells x JOIN public.sector_cells sc ON sc.cell_id=x.id WHERE sc.sector_id=p_sector AND x.active AND x.name=cell)) THEN
  RAISE EXCEPTION 'REPORT_CELL_DENIED';
 END IF;
 target_id:=(c->'recipient'->>'id')::uuid;
 IF c->'recipient'->>'kind'='group' THEN
  IF NOT EXISTS(SELECT 1 FROM public.email_recipient_groups g JOIN private.ws_ownership w ON w.relation_name='email_recipient_groups' AND w.resource_id=g.id::text AND w.sector_id=p_sector WHERE g.id=target_id AND g.active) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  IF EXISTS(SELECT 1 FROM public.email_recipient_group_members WHERE group_id=target_id AND (external_email IS NOT NULL OR num_nonnulls(profile_id,contact_id)<>1)) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  SELECT coalesce(jsonb_agg(m ORDER BY m->>'kind',m->>'id'),'[]') INTO members FROM (
   SELECT DISTINCT jsonb_build_object('kind',CASE WHEN contact_id IS NULL THEN 'profile' ELSE 'contact' END,'id',coalesce(contact_id,profile_id)) m
   FROM public.email_recipient_group_members WHERE group_id=target_id) rows;
 ELSE members:=jsonb_build_array(c->'recipient'); END IF;
 IF jsonb_array_length(members)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENTS_EMPTY'; END IF;
 IF jsonb_array_length(members)>50 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_LIMIT'; END IF;
 FOR member IN SELECT value FROM jsonb_array_elements(members) LOOP
  target_id:=(member->>'id')::uuid; target_kind:=member->>'kind'; target_name:=NULL; phone:=NULL;
  IF target_kind='contact' THEN
   SELECT name,report_phone INTO target_name,phone FROM public.report_contacts WHERE id=target_id AND sector_id=p_sector AND active AND report_delivery_enabled;
   allowed:=private.report_contact_cells(target_id,p_sector,selected);
  ELSIF target_kind='profile' THEN
   SELECT name,report_phone INTO target_name,phone FROM public.profiles p WHERE id=target_id AND active AND report_delivery_enabled
    AND (p.role='admin' OR EXISTS(SELECT 1 FROM public.sector_profiles sp WHERE sp.profile_id=p.id AND sp.sector_id=p_sector));
   allowed:=private.report_recipient_cells(target_id,p_sector,selected);
  ELSE RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  IF target_name IS NULL OR phone IS NULL OR phone !~ '^\+[1-9][0-9]{7,14}$' THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  allowed:=ARRAY(SELECT cell FROM unnest(allowed) cell WHERE private.telegram_cells_allowed(p_actor,ARRAY[cell]) ORDER BY cell);
  IF cardinality(allowed)=0 THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
  IF EXISTS(SELECT 1 FROM jsonb_array_elements(result) r WHERE r->>'phone'=phone) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DUPLICATE'; END IF;
  result:=result||jsonb_build_array(jsonb_build_object('kind',target_kind,'id',target_id,'name',target_name,'phone',phone,'cells',allowed));
 END LOOP;
 RETURN result;
END $$;

CREATE FUNCTION public.whatsapp_report_schedules_v1(p_action text,p_actor uuid,p_sector uuid,p_body jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s private.whatsapp_report_schedules; c jsonb; next_at timestamptz; recipients jsonb; response jsonb;
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector THEN RAISE EXCEPTION 'WORKSPACE_ACCESS_DENIED'; END IF;
 IF p_action='state' THEN
  RETURN jsonb_build_object('schedules',coalesce((SELECT jsonb_agg(private.whatsapp_schedule_json(x) ORDER BY x.created_at) FROM private.whatsapp_report_schedules x WHERE actor_id=p_actor AND sector_id=p_sector AND deleted_at IS NULL),'[]'),
   'runs',coalesce((SELECT jsonb_agg(x) FROM (SELECT id,"scheduleId",status,"scheduledFor",error FROM (
    SELECT id,schedule_id "scheduleId",status,scheduled_for "scheduledFor",error FROM private.whatsapp_report_runs WHERE actor_id=p_actor AND sector_id=p_sector AND parent_id IS NULL ORDER BY scheduled_for DESC LIMIT 50) rows) x),'[]'));
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('whatsapp-schedule-owner/'||p_actor::text||'/'||p_sector::text,0));
 c:=CASE WHEN p_action='save' THEN p_body->'schedule' ELSE p_body END;
 IF c->>'id' IS NOT NULL THEN
  SELECT * INTO s FROM private.whatsapp_report_schedules WHERE id=(c->>'id')::uuid AND actor_id=p_actor AND sector_id=p_sector AND deleted_at IS NULL FOR UPDATE;
  IF s.id IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND'; END IF;
  IF (c->>'version')::integer IS DISTINCT FROM s.version THEN RAISE EXCEPTION 'REPORT_SCHEDULE_VERSION_CONFLICT'; END IF;
 ELSIF p_action<>'save' THEN RAISE EXCEPTION 'REPORT_SCHEDULE_NOT_FOUND'; END IF;
 IF p_action='delete' THEN
  UPDATE private.whatsapp_report_schedules SET deleted_at=now(),enabled=false,next_run_at=NULL,version=version+1,updated_at=now() WHERE id=s.id;
  -- Do not acquire run locks while holding the schedule. The runner releases
  -- run -> schedule; changing the version denies new transport immediately,
  -- while its existing children remain available for status reconciliation.
  RETURN '{}'::jsonb;
 END IF;
 IF p_action='toggle' THEN c:=s.config||jsonb_build_object('enabled',p_body->'enabled');
 ELSIF p_action<>'save' THEN RAISE EXCEPTION 'REPORT_ACTION_INVALID'; END IF;
 IF jsonb_typeof(c) IS DISTINCT FROM 'object' OR length(btrim(c->>'name')) NOT BETWEEN 1 AND 120
  OR c->>'reportType' NOT IN('daily_production','production_goals','production_alerts','lot_progress') OR c->>'frequency' NOT IN('once','daily','weekly')
  OR c->>'dateMode' NOT IN('current_day','previous_day') OR c->>'timezone'<>'America/Sao_Paulo'
  OR c->'recipient'->>'kind' NOT IN('contact','profile','group') OR jsonb_typeof(c->'enabled') IS DISTINCT FROM 'boolean'
  OR jsonb_typeof(c->'cells') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'cells')>100
  OR jsonb_typeof(c->'shifts') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'shifts') NOT BETWEEN 1 AND 3
  OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(c->'shifts') x WHERE x NOT IN('1º Turno','2º Turno','3º Turno'))
  OR c->>'frequency'='weekly' AND (jsonb_typeof(c->'daysOfWeek') IS DISTINCT FROM 'array' OR jsonb_array_length(c->'daysOfWeek') NOT BETWEEN 1 AND 7
   OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(c->'daysOfWeek') x WHERE x !~ '^[0-6]$')) THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 IF NOT c ?& ARRAY['name','reportType','frequency','dateMode','timezone','recipient','enabled','cells','shifts','timeLocal'] THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 -- A recipient may have been disabled since the schedule was created. The
 -- owner must still be able to stop it; enabling/saving validates the audience.
 IF NOT (p_action='toggle' AND c->'enabled'='false'::jsonb) THEN
  recipients:=private.whatsapp_report_targets(p_actor,p_sector,c);
 END IF;
 next_at:=private.whatsapp_next_run(c,now());
 IF (c->>'enabled')::boolean AND next_at IS NULL THEN RAISE EXCEPTION 'REPORT_SCHEDULE_PAST'; END IF;
 c:=c-'id'-'version';
 IF s.id IS NULL THEN
  IF (SELECT count(*) FROM private.whatsapp_report_schedules WHERE actor_id=p_actor AND sector_id=p_sector AND deleted_at IS NULL)>=100 THEN RAISE EXCEPTION 'REPORT_SCHEDULE_LIMIT'; END IF;
  INSERT INTO private.whatsapp_report_schedules(actor_id,sector_id,config,enabled,next_run_at)
   VALUES(p_actor,p_sector,c,(c->>'enabled')::boolean,CASE WHEN (c->>'enabled')::boolean THEN next_at END) RETURNING * INTO s;
 ELSE
  UPDATE private.whatsapp_report_schedules SET config=c,enabled=(c->>'enabled')::boolean,next_run_at=CASE WHEN (c->>'enabled')::boolean THEN next_at END,
   version=version+1,completed_at=NULL,updated_at=now() WHERE id=s.id RETURNING * INTO s;
  -- The version guard invalidates old drafts without taking a run lock in
  -- reverse order to release. A frozen delivery must still be reconciled.
 END IF;
 RETURN jsonb_build_object('schedule',private.whatsapp_schedule_json(s));
END $$;

CREATE FUNCTION private.whatsapp_run_guard(r private.whatsapp_report_runs) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s private.whatsapp_report_schedules; recipients jsonb; target jsonb;
BEGIN
 SELECT * INTO s FROM private.whatsapp_report_schedules WHERE id=r.schedule_id;
 IF s.id IS NULL OR s.deleted_at IS NOT NULL OR s.version<>r.schedule_version OR NOT(s.enabled OR s.config->>'frequency'='once' AND s.completed_at IS NOT NULL) THEN RAISE EXCEPTION 'REPORT_SCHEDULE_CANCELLED'; END IF;
 recipients:=private.whatsapp_report_targets(r.actor_id,r.sector_id,r.config);
 IF r.parent_id IS NOT NULL THEN
  SELECT x INTO target FROM jsonb_array_elements(recipients) x WHERE x->>'kind'=r.target->>'kind' AND x->>'id'=r.target->>'id';
  IF target IS NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
  IF target->>'phone' IS DISTINCT FROM r.target->>'phone' THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CHANGED'; END IF;
  IF NOT ((target->'cells') @> (r.target->'cells')) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_CELL_DENIED'; END IF;
 END IF;
 RETURN recipients;
END $$;

CREATE FUNCTION public.claim_whatsapp_report_runs_v1(p_lock uuid,p_limit integer DEFAULT 5) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE s private.whatsapp_report_schedules; r private.whatsapp_report_runs; audience jsonb; target jsonb; result jsonb:='[]'; next_at timestamptz; e text;
BEGIN
 PERFORM private.telegram_service_guard();
 IF p_lock IS NULL THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
 FOR s IN SELECT * FROM private.whatsapp_report_schedules WHERE enabled AND deleted_at IS NULL AND next_run_at<=now() ORDER BY next_run_at,id LIMIT 10 FOR UPDATE SKIP LOCKED LOOP
  INSERT INTO private.whatsapp_report_runs(schedule_id,actor_id,sector_id,schedule_version,scheduled_for,config,expires_at)
   VALUES(s.id,s.actor_id,s.sector_id,s.version,s.next_run_at,s.config,greatest(s.next_run_at,now())+interval '1 hour') ON CONFLICT DO NOTHING;
  next_at:=CASE WHEN s.config->>'frequency'<>'once' THEN private.whatsapp_next_run(s.config,now()) END;
  UPDATE private.whatsapp_report_schedules SET next_run_at=next_at,enabled=next_at IS NOT NULL,completed_at=CASE WHEN next_at IS NULL THEN now() END,updated_at=now() WHERE id=s.id;
 END LOOP;
 FOR r IN SELECT * FROM private.whatsapp_report_runs WHERE parent_id IS NULL AND status='preparing' AND next_retry_at<=now() AND (locked_until IS NULL OR locked_until<now()) ORDER BY scheduled_for,id LIMIT greatest(1,least(p_limit,10)) FOR UPDATE SKIP LOCKED LOOP
  BEGIN
   -- Frozen children still need status reconciliation after the dispatch window.
   IF r.expires_at<=now() AND NOT EXISTS(SELECT 1 FROM private.whatsapp_report_runs x WHERE x.parent_id=r.id AND x.draft IS NOT NULL) THEN RAISE EXCEPTION 'REPORT_SCHEDULE_EXPIRED'; END IF;
   IF r.targets IS NULL THEN
    audience:=private.whatsapp_run_guard(r);
    UPDATE private.whatsapp_report_runs SET targets=audience WHERE id=r.id;
    FOR target IN SELECT value FROM jsonb_array_elements(audience) LOOP
     INSERT INTO private.whatsapp_report_runs(schedule_id,parent_id,target_key,actor_id,sector_id,schedule_version,scheduled_for,config,target,expires_at)
      VALUES(r.schedule_id,r.id,target->>'kind'||':'||(target->>'id'),r.actor_id,r.sector_id,r.schedule_version,r.scheduled_for,r.config,target,r.expires_at) ON CONFLICT DO NOTHING;
    END LOOP;
   END IF;
   UPDATE private.whatsapp_report_runs SET lock_token=p_lock,locked_until=now()+interval '2 minutes',updated_at=now() WHERE id=r.id;
   result:=result||jsonb_build_array(jsonb_build_object('id',r.id,'sectorId',r.sector_id,'actorId',r.actor_id,'scheduledFor',r.scheduled_for,'config',r.config));
  EXCEPTION WHEN OTHERS THEN
   e:=CASE WHEN SQLERRM ~ '^[A-Z][A-Z0-9_]{2,80}$' THEN SQLERRM ELSE 'REPORT_SCHEDULE_UNAVAILABLE' END;
   UPDATE private.whatsapp_report_runs SET status='blocked',error=e,updated_at=now() WHERE id=r.id;
   UPDATE private.whatsapp_report_schedules SET last_run_at=r.scheduled_for,last_status='blocked',last_error=e WHERE id=r.schedule_id;
  END;
 END LOOP;
 RETURN result;
END $$;

CREATE FUNCTION public.whatsapp_report_run_v1(p_action text,p_run uuid,p_lock uuid DEFAULT NULL,p_body jsonb DEFAULT '{}') RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE r private.whatsapp_report_runs; parent private.whatsapp_report_runs; draft jsonb; next_state text; result jsonb; e text;
BEGIN
 PERFORM private.telegram_service_guard();
 SELECT * INTO r FROM private.whatsapp_report_runs WHERE id=p_run FOR UPDATE;
 IF r.id IS NULL THEN RAISE EXCEPTION 'REPORT_RUN_NOT_FOUND'; END IF;
 IF p_action='authorize' THEN
  IF r.parent_id IS NULL OR r.draft IS NULL OR r.status NOT IN('queued','sending') OR r.expires_at<=now() THEN RAISE EXCEPTION 'REPORT_RUN_NOT_READY'; END IF;
  PERFORM private.whatsapp_run_guard(r);
  RETURN jsonb_build_object('authorized',true,'runId',r.id,'draft',r.draft,'snapshotHash',r.snapshot_hash);
 END IF;
 IF p_action='children' THEN
  IF r.lock_token IS DISTINCT FROM p_lock OR r.locked_until<now() THEN RAISE EXCEPTION 'REPORT_LEASE_LOST'; END IF;
  RETURN jsonb_build_object('context',(SELECT jsonb_build_object('id',s.id,'name',s.name,'active',s.active,'scopedRelations',(private.ws_release()->'scoped_relations')) FROM public.sectors s WHERE s.id=r.sector_id),
   'children',coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.target_key) FROM private.whatsapp_report_runs x WHERE parent_id=r.id),'[]'));
 END IF;
 IF r.parent_id IS NOT NULL THEN
  SELECT * INTO parent FROM private.whatsapp_report_runs WHERE id=r.parent_id;
  IF parent.lock_token IS DISTINCT FROM p_lock OR parent.locked_until<now() THEN RAISE EXCEPTION 'REPORT_LEASE_LOST'; END IF;
 ELSE
  IF r.lock_token IS DISTINCT FROM p_lock OR r.locked_until<now() THEN RAISE EXCEPTION 'REPORT_LEASE_LOST'; END IF;
 END IF;
 IF p_action='freeze' THEN
  PERFORM private.whatsapp_run_guard(r);
  draft:=p_body->'draft';
  IF r.parent_id IS NULL OR draft->>'id' IS DISTINCT FROM r.id::text OR draft->>'actor' IS DISTINCT FROM r.actor_id::text OR draft->>'sector' IS DISTINCT FROM r.sector_id::text
   OR draft->>'phone' IS DISTINCT FROM r.target->>'phone' OR draft->>'name' IS DISTINCT FROM r.target->>'name'
   OR draft->'selection'->>'reportType' IS DISTINCT FROM r.config->>'reportType' OR draft->'selection'->'cells' IS DISTINCT FROM r.target->'cells'
   OR draft->'selection'->'shifts' IS DISTINCT FROM r.config->'shifts'
   OR draft->'selection'->>(CASE WHEN r.target->>'kind'='contact' THEN 'contactId' ELSE 'profileId' END) IS DISTINCT FROM r.target->>'id'
   OR draft->'selection'->>'date' IS DISTINCT FROM (((r.scheduled_for AT TIME ZONE 'America/Sao_Paulo')::date-CASE WHEN r.config->>'dateMode'='previous_day' THEN 1 ELSE 0 END)::text)
   OR jsonb_typeof(draft->'text') IS DISTINCT FROM 'string' OR length(draft->>'text') NOT BETWEEN 1 AND 12000 THEN RAISE EXCEPTION 'REPORT_SNAPSHOT_INVALID'; END IF;
  IF r.draft IS NOT NULL THEN
   IF r.draft IS DISTINCT FROM draft THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
  ELSIF r.status='preparing' THEN
   UPDATE private.whatsapp_report_runs SET draft=p_body->'draft',snapshot_hash=encode(extensions.digest((p_body->'draft')::text,'sha256'),'hex'),status='queued',updated_at=now() WHERE id=r.id RETURNING * INTO r;
  ELSE RAISE EXCEPTION 'REPORT_RUN_NOT_READY'; END IF;
  RETURN to_jsonb(r);
 ELSIF p_action='result' THEN
  next_state:=p_body->>'status'; e:=p_body->>'error';
  IF next_state NOT IN('queued','sending','sent','unknown','expired','blocked','skipped','cancelled') OR e IS NOT NULL AND e !~ '^[A-Z][A-Z0-9_]{2,80}$' THEN RAISE EXCEPTION 'REPORT_CONFIGURATION_INVALID'; END IF;
  -- An accepted transport result never gets reset to a retry or a fresh payload.
  IF r.status IN('sent','unknown','expired','blocked','skipped','cancelled') THEN RETURN to_jsonb(r); END IF;
  UPDATE private.whatsapp_report_runs SET status=next_state,error=e,next_retry_at=now()+interval '1 minute',updated_at=now() WHERE id=r.id RETURNING * INTO r;
  RETURN to_jsonb(r);
 ELSIF p_action='release' AND r.parent_id IS NULL THEN
  -- Pending children retain immutable payloads; the next cron reads status first.
  SELECT CASE WHEN count(*) FILTER(WHERE status IN('preparing','queued','sending'))>0 THEN 'preparing'
   WHEN bool_and(status='sent') THEN 'sent' WHEN bool_and(status='skipped') THEN 'skipped'
   WHEN count(*) FILTER(WHERE status='unknown')>0 THEN 'unknown' WHEN count(*) FILTER(WHERE status='sent')>0 THEN 'partial'
   WHEN bool_and(status='cancelled') THEN 'cancelled' WHEN bool_and(status='expired') THEN 'expired' ELSE 'blocked' END,
   min(error) FILTER(WHERE error IS NOT NULL) INTO next_state,e FROM private.whatsapp_report_runs WHERE parent_id=r.id;
  next_state:=coalesce(next_state,'blocked');
  UPDATE private.whatsapp_report_runs SET status=next_state,error=coalesce(p_body->>'error',e),lock_token=NULL,locked_until=NULL,next_retry_at=now()+interval '1 minute',updated_at=now() WHERE id=r.id;
  UPDATE private.whatsapp_report_schedules SET last_run_at=r.scheduled_for,last_status=CASE WHEN next_state='preparing' THEN 'queued' ELSE next_state END,last_error=coalesce(p_body->>'error',e) WHERE id=r.schedule_id;
  RETURN jsonb_build_object('status',next_state);
 END IF;
 RAISE EXCEPTION 'REPORT_ACTION_INVALID';
END $$;

-- Only the Edge Function sees this credential. It cannot be read by browser roles.
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='leoflow_whatsapp_scheduler_transport') THEN
  PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'leoflow_whatsapp_scheduler_transport','WhatsApp scheduled report transport');
 END IF;
END $$;
CREATE FUNCTION public.whatsapp_report_transport_v1() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 PERFORM private.telegram_service_guard();
 RETURN jsonb_build_object('secret',(SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='leoflow_whatsapp_scheduler_transport'),
  'gatewayUrl','https://leoflow-whatsapp-pilot.gilsantos-pereira.workers.dev/internal/scheduled-report');
END $$;

REVOKE ALL ON FUNCTION private.whatsapp_schedule_json(private.whatsapp_report_schedules),private.whatsapp_next_run(jsonb,timestamptz),private.whatsapp_report_targets(uuid,uuid,jsonb),private.whatsapp_run_guard(private.whatsapp_report_runs) FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb),public.claim_whatsapp_report_runs_v1(uuid,integer),public.whatsapp_report_run_v1(text,uuid,uuid,jsonb),public.whatsapp_report_transport_v1() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_report_schedules_v1(text,uuid,uuid,jsonb),public.claim_whatsapp_report_runs_v1(uuid,integer),public.whatsapp_report_run_v1(text,uuid,uuid,jsonb),public.whatsapp_report_transport_v1() TO service_role;

-- Reuse the existing cron URL/secret expression, without reading or printing its value.
-- The existing Telegram/email task is not modified or re-scheduled.
DO $$ DECLARE existing text; source_url text; target_url text; BEGIN
 SELECT command INTO STRICT existing FROM cron.job WHERE jobname='run-send-scheduled-reports';
 IF position('x-cron-secret' IN existing)=0 THEN RAISE EXCEPTION 'REPORT_CRON_COMMAND_UNEXPECTED'; END IF;
 IF position('acprod_reports_cron_url' IN existing)>0 THEN
  SELECT decrypted_secret INTO STRICT source_url FROM vault.decrypted_secrets WHERE name='acprod_reports_cron_url';
  IF source_url !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/send-scheduled-reports$' THEN RAISE EXCEPTION 'REPORT_CRON_URL_UNEXPECTED'; END IF;
  target_url:=replace(source_url,'/functions/v1/send-scheduled-reports','/functions/v1/whatsapp-report-schedules');
  IF NOT EXISTS(SELECT 1 FROM vault.secrets WHERE name='leoflow_whatsapp_scheduler_url') THEN
   PERFORM vault.create_secret(target_url,'leoflow_whatsapp_scheduler_url','WhatsApp schedule cron URL');
  ELSIF (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='leoflow_whatsapp_scheduler_url') IS DISTINCT FROM target_url THEN
   RAISE EXCEPTION 'REPORT_CRON_URL_UNEXPECTED';
  END IF;
  existing:=replace(existing,'acprod_reports_cron_url','leoflow_whatsapp_scheduler_url');
 ELSIF position('/functions/v1/send-scheduled-reports' IN existing)>0 THEN
  existing:=replace(existing,'/functions/v1/send-scheduled-reports','/functions/v1/whatsapp-report-schedules');
 ELSE RAISE EXCEPTION 'REPORT_CRON_COMMAND_UNEXPECTED'; END IF;
 PERFORM cron.schedule('run-whatsapp-report-schedules','* * * * *',existing);
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
