-- Run the operational external-contact rollback and revert callers first.
-- Keep all projections/columns so history remains readable. Disable only the
-- new server read endpoint; existing report projections retain their grants.
REVOKE ALL ON public.ws_data_report_contacts FROM service_role;
SELECT pg_notify('pgrst','reload schema');
