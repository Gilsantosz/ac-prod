-- Revert the frontend/Edge caller before disabling this new entry point.
-- Keep saved contacts, ownership invalidations and delivery history intact.
REVOKE EXECUTE ON FUNCTION public.admin_edit_profile_contact_v1(uuid,uuid,uuid,jsonb) FROM service_role;
