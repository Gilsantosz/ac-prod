ALTER FUNCTION private.dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout = '20s';
ALTER FUNCTION private.dashboard_external_completion_cached_v1(text,date,date,uuid) SET statement_timeout = '20s';
ALTER FUNCTION public.get_dashboard_external_completion_batch_v2(date,date,uuid) SET statement_timeout = '20s';
-- Reaplicar também o marcador de 20261114020000 (proconfig com statement_timeout=20s,
-- release 20261114_dashboard_revision_cache_v1 / migration 20261114010000).
