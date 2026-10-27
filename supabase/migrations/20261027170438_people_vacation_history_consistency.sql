-- A supervisor must be able to re-read a draft they saved. History includes all
-- dates for the same authorized employee IDs; it never broadens team membership.
do $patch$
declare
  body text := pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure);
  previous_filter text := $old$WHERE r.employee_id=ANY(ids) AND ((hr OR vman) AND r.sector_id=s OR (r.status IN('approved','in_progress','completed') OR r.control_confirmed AND r.status NOT IN('cancelled','rejected')) AND r.start_date<=p_to AND r.end_date>=p_from)$old$;
  next_filter text := $new$WHERE r.employee_id=ANY(ids) AND ((hr OR vman OR coalesce((perms->>'manage_schedules')::boolean,false)) AND r.sector_id=s OR (r.status IN('approved','in_progress','completed') OR r.control_confirmed AND r.status NOT IN('cancelled','rejected')))$new$;
  previous_dto text := $old$'control_confirmed',r.control_confirmed,'timezone'$old$;
  next_dto text := $new$'control_confirmed',r.control_confirmed,'imported_schedule',coalesce(r.historical_fact AND r.source LIKE 'LSM-Ferias%' AND (r.compliance_status IS NULL OR r.compliance_status='pending') AND nullif(r.legal_validation->>'checked_at','') IS NULL,false),'timezone'$new$;
begin
  if position(next_filter in body)>0 and position(next_dto in body)>0 then return; end if;
  if (length(body)-length(replace(body,previous_filter,'')))/length(previous_filter)<>1
     or (length(body)-length(replace(body,previous_dto,'')))/length(previous_dto)<>1 then
    raise exception 'PEOPLE_VACATION_HISTORY_PATCH_MISMATCH';
  end if;
  execute replace(replace(body,previous_filter,next_filter),previous_dto,next_dto);
end $patch$;
