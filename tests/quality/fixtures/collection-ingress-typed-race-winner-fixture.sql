-- Fixture-only interposition: mimic a winner becoming visible after the first receipt lookup and before RETURNING.
-- It does not read TEMP/local state and is not deployed. Real receipt/queue callbacks and workspace guards remain enabled.
CREATE FUNCTION public.fixture_interpose_receipt_winner() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE winner uuid;message_id bigint;
BEGIN
 IF pg_trigger_depth()>1 THEN RETURN NEW;END IF;
 INSERT INTO public.coletas_producao(client_event_id,tag_lida,timestamp_leitura,status_sincronizacao,event_kind,reader_type,device_id,device_sequence,batch_id,batch_sequence,payload,auth_user_id,pipeline_version,captured_at_client,received_at_db,enqueued_at,source_mode,operator_session_id,operator_id,cell_id,machine_id,app_version,queue_name)
 VALUES(NEW.client_event_id,CASE WHEN current_setting('fixture.race_conflicting_value',true)='on' THEN '00000002' ELSE NEW.tag_lida END,NEW.timestamp_leitura,'recebida',NEW.event_kind,NEW.reader_type,NEW.device_id,NEW.device_sequence,NEW.batch_id,NEW.batch_sequence,NEW.payload,NEW.auth_user_id,NEW.pipeline_version,NEW.captured_at_client,NEW.received_at_db,NEW.enqueued_at,NEW.source_mode,NEW.operator_session_id,NEW.operator_id,NEW.cell_id,NEW.machine_id,NEW.app_version,NEW.queue_name)
 RETURNING id INTO winner;
 SELECT pgmq.send(NEW.queue_name,jsonb_build_object('receipt_id',winner,'client_event_id',NEW.client_event_id,'pipeline_version',3,'source_mode',NEW.source_mode)) INTO message_id;
 UPDATE public.coletas_producao SET queue_message_id=message_id WHERE id=winner;
 RETURN NULL;
END;$$;
CREATE TRIGGER b_fixture_interpose BEFORE INSERT ON public.coletas_producao FOR EACH ROW EXECUTE FUNCTION public.fixture_interpose_receipt_winner();
