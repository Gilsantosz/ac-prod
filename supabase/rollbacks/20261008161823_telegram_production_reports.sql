-- Pause Telegram before reverting application/functions. Preserve all history.
-- Execute with a trusted database administrator connection, never in the browser.
BEGIN;
SELECT set_config('request.jwt.claim.role', 'service_role', true);
SELECT set_config('request.headers', '{}', true);
UPDATE public.report_schedules
SET enabled = false, paused_reason = 'TELEGRAM_RELEASE_ROLLBACK'
WHERE channel = 'telegram';
UPDATE public.telegram_destinations SET active = false, updated_at = now();
COMMIT;
