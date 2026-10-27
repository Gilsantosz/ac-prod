-- Only the corporate employee identifier is added to an already scoped row.
-- Login credentials, team/sector predicates and function privileges are unchanged.
do $patch$
declare
  body text := pg_get_functiondef('private.hr_workspace_snapshot(date,date)'::regprocedure);
  previous text := $old$ELSE jsonb_build_object('id',e.id,'name',e.name,'active',e.active,'revision',e.revision,'operator_id',e.operator_id$old$;
  next text := $new$ELSE jsonb_build_object('id',e.id,'name',e.name,'corporate_id',CASE WHEN coalesce((perms->>'manage_schedules')::boolean,false) OR coalesce((perms->>'manage_vacations')::boolean,false) THEN e.corporate_id END,'active',e.active,'revision',e.revision,'operator_id',e.operator_id$new$;
begin
  if position(next in body)>0 then return; end if;
  if (length(body)-length(replace(body,previous,'')))/length(previous)<>1 then
    raise exception 'PEOPLE_SHARE_REGISTRATION_PATCH_MISMATCH';
  end if;
  execute replace(body,previous,next);
end $patch$;
