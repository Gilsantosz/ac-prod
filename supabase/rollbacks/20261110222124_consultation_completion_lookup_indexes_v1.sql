SET LOCAL lock_timeout='1s';
DROP INDEX IF EXISTS public.consultation_planned_stage_lookup_v3;
DROP INDEX IF EXISTS public.consultation_completed_piece_lookup_v3;
DROP INDEX IF EXISTS private.consultation_completed_evidence_lookup_v3;
DROP INDEX IF EXISTS public.rework_original_piece_lookup_v1;
DROP INDEX IF EXISTS public.rework_replacement_piece_lookup_v1;
