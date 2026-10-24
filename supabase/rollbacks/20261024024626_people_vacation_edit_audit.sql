-- Restores only the prior command body. Existing reasons, vacation records,
-- ledger entries and revision history are retained. Prefer a forward fix.
do $rollback$
declare body text; patched text; guard text := $guard$
  IF old_body->>'status' IN('approved','in_progress','completed') THEN
   IF body->>'employment_id' IS DISTINCT FROM old_body->>'employment_id' OR body->>'period_id' IS DISTINCT FROM old_body->>'period_id' THEN
    RAISE EXCEPTION 'HR_OFFICIAL_PERIOD_LOCKED';
   END IF;
   IF body->>'start_date' IS DISTINCT FROM old_body->>'start_date' OR body->>'end_date' IS DISTINCT FROM old_body->>'end_date' OR body->>'status'='cancelled' THEN
    -- A new reason is required for each date correction/cancellation; an old
    -- saved reason cannot silently authorize another change via a tiny patch.
    IF length(btrim(coalesce(p_payload->>'change_reason',''))) < 10 OR length(p_payload->>'change_reason') > 2000 THEN
     RAISE EXCEPTION 'HR_VACATION_CHANGE_REASON_REQUIRED';
    END IF;
   END IF;
  END IF;
$guard$;
begin
 select pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure) into body;
 if (length(body)-length(replace(body,guard,'')))/length(guard)<>1
    or position('expected_return_at,actual_return_at,change_reason,source,projected,historical_status' in body)=0 then
  raise exception 'HR_VACATION_EDIT_ROLLBACK_DRIFT';
 end if;
 patched := replace(body,guard,'');
 patched := replace(patched,'expected_return_at,actual_return_at,change_reason,source,projected,historical_status','expected_return_at,actual_return_at,source,projected,historical_status');
 execute patched;
end $rollback$;
