-- Reverte supabase/migrations/20261115020000_dashboard_cache_revision_ttl_v1.sql:
-- volta o teto do cache do Painel para 15 minutos. Idempotente.
SET lock_timeout='5s';
DO $patch$
DECLARE def text;
  before_text constant text := $t$cached.computed_at > clock_timestamp()-interval '12 hours'$t$;
  after_text constant text := $t$cached.computed_at > clock_timestamp()-interval '15 minutes'$t$;
BEGIN
  def := pg_get_functiondef('private.dashboard_external_completion_cached_v1(text,date,date,uuid)'::regprocedure);
  IF strpos(def, before_text) > 0 THEN EXECUTE replace(def, before_text, after_text); END IF;
END
$patch$;
