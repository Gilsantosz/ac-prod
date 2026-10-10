-- Resolve the last prior day with valid sector readings using DailySummary rules.
ALTER TABLE public.report_schedules DROP CONSTRAINT telegram_schedule_format;
ALTER TABLE public.report_schedules ADD CONSTRAINT telegram_schedule_format CHECK(channel<>'telegram' OR
 (format='text' AND (telegram_destination_id IS NOT NULL OR cardinality(recipient_profile_ids)>0 OR cardinality(recipient_group_ids)>0)
 AND report_type IN('daily_production','shift_closure') AND frequency IN('daily','workdays') AND timezone='America/Sao_Paulo'
 AND period_mode IN('current_day','previous_day','last_productive_day','closed_shift')));

-- Freeze the chosen productive date before preparing any member. A resumed or
-- concurrent distribution keeps that same day even when late readings arrive.
CREATE OR REPLACE FUNCTION private.report_distribution_history_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF OLD.distribution_snapshot IS NOT NULL AND NEW.distribution_snapshot IS DISTINCT FROM OLD.distribution_snapshot THEN RAISE EXCEPTION 'REPORT_SNAPSHOT_IMMUTABLE'; END IF;
 IF OLD.distribution_snapshot IS NOT NULL AND OLD.period_start IS NOT NULL AND
 (NEW.period_start IS DISTINCT FROM OLD.period_start OR NEW.period_end IS DISTINCT FROM OLD.period_end) THEN RAISE EXCEPTION 'REPORT_SNAPSHOT_IMMUTABLE'; END IF;
 IF OLD.parent_run_id IS DISTINCT FROM NEW.parent_run_id THEN RAISE EXCEPTION 'REPORT_SNAPSHOT_IMMUTABLE'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.report_distribution_history_guard() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.report_distribution_history_guard() TO service_role;
