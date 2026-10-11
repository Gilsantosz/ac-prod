-- Run the operational external-contact rollback first. Keep memberships/history.
CREATE OR REPLACE FUNCTION public.block_external_email_group_member() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
BEGIN
 IF NEW.profile_id IS NULL OR NEW.external_email IS NOT NULL THEN RAISE EXCEPTION 'Selecione um usuário cadastrado para o grupo de relatórios.'; END IF;
 RETURN NEW;
END $$;
