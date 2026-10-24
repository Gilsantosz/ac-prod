-- Return only the schedule classification, keeping legal documents redacted.
do $guard$ begin
 if md5(pg_get_functiondef('private.people_control_workspace(date,date)'::regprocedure))<>'2e377cf56b564d3e0cd87e1709ec2315' then raise exception 'PEOPLE_CONTROL_SNAPSHOT_DRIFT'; end if;
end $guard$;
create or replace function private.people_control_workspace(p_from date,p_to date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $function$
 with snapshot as materialized(select private.hr_workspace_snapshot(p_from,p_to) b)
 select b||jsonb_build_object('control_mode',true,'vacation_periods','[]'::jsonb,'calendars','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,
  'vacations',(select coalesce(jsonb_agg((x-'legal_validation'-'decision_versions'-'notice_date'-'payment_date'-'abono_request_date'-'financial_status'-'compliance_status')||jsonb_build_object('imported_schedule',coalesce((x->>'historical_fact')::boolean,false) and coalesce(x->>'source','') like 'LSM-Ferias%' and x->>'compliance_status'='pending' and nullif(x#>>'{legal_validation,checked_at}','') is null)),'[]') from jsonb_array_elements(b->'vacations') x)) from snapshot;
$function$;
