-- Fixture identifiers make old/new functional values directly comparable. No callback reads internal ingress state.
CREATE FUNCTION public.fixture_ingress_id() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
 IF TG_TABLE_NAME='coletas_producao' THEN NEW.id:=md5('receipt:'||NEW.client_event_id)::uuid;
 ELSIF TG_TABLE_NAME='production_stage_readings' THEN NEW.id:=md5('reading:'||NEW.client_event_id)::uuid;
 ELSIF TG_TABLE_NAME='production_collection_events' THEN NEW.id:=md5('event:'||NEW.client_event_id)::uuid;
 ELSIF TG_TABLE_NAME='collection_projection_outbox' THEN NEW.id:=md5('outbox:'||NEW.client_event_id||':'||NEW.projection_revision)::uuid; END IF;
 RETURN NEW;END;$$;
CREATE TRIGGER a_fixture_id BEFORE INSERT ON public.coletas_producao FOR EACH ROW EXECUTE FUNCTION public.fixture_ingress_id();
CREATE TRIGGER a_fixture_id BEFORE INSERT ON public.production_stage_readings FOR EACH ROW EXECUTE FUNCTION public.fixture_ingress_id();
CREATE TRIGGER a_fixture_id BEFORE INSERT ON public.production_collection_events FOR EACH ROW EXECUTE FUNCTION public.fixture_ingress_id();
CREATE TRIGGER a_fixture_id BEFORE INSERT ON public.collection_projection_outbox FOR EACH ROW EXECUTE FUNCTION public.fixture_ingress_id();
CREATE TABLE public.fixture_receipt_callbacks(ordinal bigint GENERATED ALWAYS AS IDENTITY,kind text,client_event_id text,receipt jsonb,actor uuid);
CREATE FUNCTION public.fixture_receipt_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
 INSERT INTO public.fixture_receipt_callbacks(kind,client_event_id,receipt,actor) VALUES(TG_OP,NEW.client_event_id,to_jsonb(NEW),auth.uid());RETURN NULL;END;$$;
CREATE TRIGGER z_fixture_snapshot AFTER INSERT OR UPDATE ON public.coletas_producao FOR EACH ROW EXECUTE FUNCTION public.fixture_receipt_snapshot();
CREATE TABLE public.fixture_statement_callbacks(ordinal bigint GENERATED ALWAYS AS IDENTITY,kind text,receipts jsonb,actor uuid);
CREATE FUNCTION public.fixture_statement_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN
 INSERT INTO public.fixture_statement_callbacks(kind,receipts,actor) SELECT 'INSERT',(SELECT jsonb_agg(to_jsonb(n) ORDER BY n.client_event_id) FROM fixture_new_receipts n),auth.uid();RETURN NULL;END;$$;
CREATE TRIGGER z_fixture_statement AFTER INSERT ON public.coletas_producao REFERENCING NEW TABLE AS fixture_new_receipts FOR EACH STATEMENT EXECUTE FUNCTION public.fixture_statement_snapshot();
