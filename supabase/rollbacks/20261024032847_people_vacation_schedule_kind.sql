-- Restore the light projection without modifying any records or grants.
do $guard$ begin
 if md5(pg_get_functiondef('private.people_control_workspace(date,date)'::regprocedure))<>'3992b5223938437e34d624a2057f4c85' then raise exception 'PEOPLE_CONTROL_SNAPSHOT_ROLLBACK_DRIFT'; end if;
end $guard$;
create or replace function private.people_control_workspace(p_from date,p_to date) returns jsonb
language sql stable security invoker set search_path=pg_catalog as $function$
 with snapshot as materialized(select private.hr_workspace_snapshot(p_from,p_to) b)
 select b||jsonb_build_object('control_mode',true,'vacation_periods','[]'::jsonb,'calendars','[]'::jsonb,'skills','[]'::jsonb,'employee_skills','[]'::jsonb,'scenarios','[]'::jsonb,'import_batches','[]'::jsonb,
  'vacations',(select coalesce(jsonb_agg(x-'legal_validation'-'decision_versions'-'notice_date'-'payment_date'-'abono_request_date'-'financial_status'-'compliance_status'),'[]') from jsonb_array_elements(b->'vacations') x)) from snapshot;
$function$;
