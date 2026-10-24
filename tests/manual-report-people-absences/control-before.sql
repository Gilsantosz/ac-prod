CREATE OR REPLACE FUNCTION private.people_control_workspace(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 with snapshot as materialized(select private.hr_workspace_snapshot(p_from,p_to) b)
 select b||jsonb_build_object('control_mode',true,'vacation_periods','[]'::jsonb,'calendars','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,
  'vacations',(select coalesce(jsonb_agg((x-'legal_validation'-'decision_versions'-'notice_date'-'payment_date'-'abono_request_date'-'financial_status'-'compliance_status')||jsonb_build_object('imported_schedule',coalesce((x->>'historical_fact')::boolean,false) and coalesce(x->>'source','') like 'LSM-Ferias%' and x->>'compliance_status'='pending' and nullif(x#>>'{legal_validation,checked_at}','') is null)),'[]') from jsonb_array_elements(b->'vacations') x)) from snapshot;
$function$

