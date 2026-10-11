-- Preserve the legacy ban on arbitrary email addresses, while allowing the
-- explicit sector-scoped phone contact introduced by this release. The FK,
-- group member type constraint and workspace write guard remain mandatory.
CREATE OR REPLACE FUNCTION public.block_external_email_group_member() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.external_email IS NOT NULL OR num_nonnulls(NEW.profile_id,NEW.contact_id)<>1 THEN
  RAISE EXCEPTION 'Selecione um usuário ou um contato por celular cadastrado no setor.';
 END IF;
 RETURN NEW;
END $$;
INSERT INTO private.ws_edges(relation_name,column_name,parent_relation) VALUES('report_deliveries','contact_id','report_contacts') ON CONFLICT DO NOTHING;
