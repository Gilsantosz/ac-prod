BEGIN;
DROP FUNCTION public.report_recipient_source_rows_v1(uuid,uuid,uuid,uuid,text[],text,jsonb);
DROP FUNCTION private.recipient_report_cell_allowed_v1(text,text[],text[]);
DROP FUNCTION private.recipient_report_cell_key_v1(text);
NOTIFY pgrst,'reload schema';
COMMIT;
