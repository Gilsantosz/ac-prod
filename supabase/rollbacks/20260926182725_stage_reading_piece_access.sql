BEGIN;
SET LOCAL lock_timeout = '2s';
DROP INDEX public.idx_stage_readings_piece_status;
COMMIT;
