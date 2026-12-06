-- Excluir um número de vez (contato externo de relatórios, sem conta no LeoFlow).
-- A exclusão comum (report_recipient_remove_v1) só desativa o contato e guarda o
-- celular para poder restaurar. Esta apaga o cadastro: o contato sai dos grupos,
-- das conexões do Telegram, dos envios automáticos e da lista de removidos.
-- O histórico de entregas fica, sem o vínculo com o contato, e o número é tirado
-- dos registros de envio do WhatsApp deste setor.
BEGIN;
CREATE OR REPLACE FUNCTION public.report_contact_purge_v1(p_actor uuid,p_sector uuid,p_contact uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE target public.report_contacts; headers text; digits text; pattern text;
 member_ids text[]; destination_ids text[];
 schedules_changed int:=0; schedules_paused int:=0; whatsapp_removed int:=0; runs_cleaned int:=0;
BEGIN
 PERFORM private.telegram_actor_guard(p_actor,p_sector);
 IF private.ws_requested_sector() IS DISTINCT FROM p_sector OR p_contact IS NULL THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('report-recipient:'||p_sector||':'||p_contact,0));
 SELECT * INTO target FROM public.report_contacts WHERE id=p_contact AND sector_id=p_sector FOR UPDATE;
 IF target.id IS NULL OR NOT private.telegram_cells_allowed(p_actor,target.managed_cells) THEN RAISE EXCEPTION 'REPORT_RECIPIENT_DENIED'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('report-phone:'||target.report_phone,0));
 digits:=ltrim(target.report_phone,'+');
 -- Uma mensagem ainda a caminho deste contato precisa terminar antes.
 IF EXISTS(SELECT 1 FROM public.report_deliveries d WHERE d.contact_id=p_contact AND d.delivery_state IN('queued','processing','retry_wait'))
 OR EXISTS(SELECT 1 FROM private.whatsapp_report_runs r WHERE r.sector_id=p_sector AND r.status IN('preparing','queued','sending')
   AND (r.target::text LIKE '%'||p_contact::text||'%' OR r.targets::text LIKE '%'||p_contact::text||'%'))
 THEN RAISE EXCEPTION 'REPORT_CONTACT_DELIVERY_PENDING'; END IF;

 -- O contato pertence a este setor (conferido acima); as linhas que apontam
 -- para ele são limpas sem o filtro de setor do pedido, que volta no fim.
 headers:=current_setting('request.headers',true);
 PERFORM set_config('request.headers','{}',true);

 WITH removed AS (DELETE FROM public.email_recipient_group_members WHERE contact_id=p_contact RETURNING id)
 SELECT array_agg(id::text) INTO member_ids FROM removed;

 -- Envios por e-mail/Telegram: tira o contato quando sobra outro destinatário;
 -- se ele era o único, o envio é pausado (a referência fica, sem dados pessoais).
 WITH changed AS (UPDATE public.report_schedules s SET recipient_contact_ids=array_remove(s.recipient_contact_ids,p_contact),updated_by=p_actor
   WHERE p_contact=ANY(s.recipient_contact_ids)
    AND (cardinality(array_remove(s.recipient_contact_ids,p_contact))>0 OR cardinality(s.recipient_profile_ids)>0
      OR s.telegram_destination_id IS NOT NULL
      OR EXISTS(SELECT 1 FROM public.email_recipient_group_members m WHERE m.group_id=ANY(s.recipient_group_ids)))
   RETURNING 1)
 SELECT count(*) INTO schedules_changed FROM changed;
 WITH paused AS (UPDATE public.report_schedules s SET enabled=false,updated_by=p_actor WHERE p_contact=ANY(s.recipient_contact_ids) AND s.enabled RETURNING 1)
 SELECT count(*) INTO schedules_paused FROM paused;

 -- Agendamentos do WhatsApp feitos só para este contato deixam de existir.
 WITH removed AS (UPDATE private.whatsapp_report_schedules w SET enabled=false,deleted_at=now(),version=w.version+1,updated_at=now()
   WHERE w.sector_id=p_sector AND w.deleted_at IS NULL AND w.config->'recipient'->>'kind'='contact' AND w.config->'recipient'->>'id'=p_contact::text
   RETURNING 1)
 SELECT count(*) INTO whatsapp_removed FROM removed;

 -- O número sai dos registros de envio do WhatsApp (o resto do histórico fica).
 pattern:='"\+?'||digits||'(@[^"]*)?"';
 WITH cleaned AS (UPDATE private.whatsapp_report_runs r SET
    target=CASE WHEN r.target::text LIKE '%'||digits||'%' THEN regexp_replace(r.target::text,pattern,'null','g')::jsonb ELSE r.target END,
    targets=CASE WHEN r.targets::text LIKE '%'||digits||'%' THEN regexp_replace(r.targets::text,pattern,'null','g')::jsonb ELSE r.targets END,
    draft=CASE WHEN r.draft::text LIKE '%'||digits||'%' THEN regexp_replace(r.draft::text,pattern,'null','g')::jsonb ELSE r.draft END,
    updated_at=now()
   WHERE r.sector_id=p_sector AND (r.target::text LIKE '%'||digits||'%' OR r.targets::text LIKE '%'||digits||'%' OR r.draft::text LIKE '%'||digits||'%')
   RETURNING 1)
 SELECT count(*) INTO runs_cleaned FROM cleaned;

 DELETE FROM private.telegram_report_links WHERE contact_id=p_contact;
 WITH removed AS (DELETE FROM public.telegram_destinations t WHERE t.contact_id=p_contact
   AND NOT EXISTS(SELECT 1 FROM public.report_schedules s WHERE s.telegram_destination_id=t.id) RETURNING id)
 SELECT array_agg(id::text) INTO destination_ids FROM removed;
 UPDATE public.telegram_destinations SET contact_id=NULL,active=false,verified_at=NULL,tested_at=NULL,link_verified_at=NULL,token_version=NULL WHERE contact_id=p_contact;
 UPDATE public.report_deliveries SET contact_id=NULL WHERE contact_id=p_contact;

 DELETE FROM public.report_contacts WHERE id=p_contact;
 DELETE FROM private.ws_ownership WHERE relation_name='report_contacts' AND resource_id=p_contact::text;
 DELETE FROM private.ws_ownership WHERE relation_name='telegram_destinations' AND resource_id=ANY(coalesce(destination_ids,'{}'));
 DELETE FROM private.ws_ownership WHERE relation_name='email_recipient_group_members' AND resource_id=ANY(coalesce(member_ids,'{}'));

 PERFORM set_config('request.headers',coalesce(headers,'{}'),true);
 INSERT INTO public.system_audit_logs(user_id,action,entity,entity_id,metadata,success)
 VALUES(p_actor,'reports.external_contact_purged','report_contacts',p_contact::text,jsonb_build_object('sector_id',p_sector,'groups',coalesce(cardinality(member_ids),0),
  'schedules_changed',schedules_changed,'schedules_paused',schedules_paused,'whatsapp_schedules_removed',whatsapp_removed,'whatsapp_runs_cleaned',runs_cleaned),true);
 RETURN jsonb_build_object('success',true,'purged',true,'id',p_contact,'groups',coalesce(cardinality(member_ids),0),
  'schedulesPaused',schedules_paused,'whatsappSchedulesRemoved',whatsapp_removed);
END $$;

REVOKE ALL ON FUNCTION public.report_contact_purge_v1(uuid,uuid,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.report_contact_purge_v1(uuid,uuid,uuid) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
