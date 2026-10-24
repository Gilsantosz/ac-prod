-- A date correction to an official vacation needs a reason in the existing
-- revisioned audit trail. This does not homologate or approve any real record.
alter table public.hr_vacation_requests add column if not exists change_reason text;

do $patch$
declare body text; patched text; target text;
begin
 select pg_get_functiondef('private.hr_command(uuid,text,text,jsonb,integer)'::regprocedure) into body;
 target := 'expected_return_at,actual_return_at,source,projected,historical_status';
 if (length(body)-length(replace(body,target,'')))/length(target) <> 1 then
  raise exception 'HR_VACATION_EDIT_WHITELIST_PATCH_MISMATCH';
 end if;
 patched := replace(body,target,'expected_return_at,actual_return_at,change_reason,source,projected,historical_status');
 target := '  IF old_body->>''payment_date'' IS NOT NULL AND (body->>''abono_days'')::numeric<(old_body->>''abono_days'')::numeric THEN RAISE EXCEPTION ''HR_PAID_ABONO_LOCKED''; END IF;';
 if (length(patched)-length(replace(patched,target,'')))/length(target) <> 1 then
  raise exception 'HR_VACATION_EDIT_GUARD_PATCH_MISMATCH';
 end if;
 patched := replace(patched,target,$guard$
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
$guard$ || target);
 execute patched;
end $patch$;
