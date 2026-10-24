-- An unverified imported date is not proof of consumed vacation days.
-- Permit audited date corrections; grant decisions and ledger-backed records
-- retain their existing protected workflow.
do $patch$
declare body text; changed text; target text:=$target$  today:=(now() at time zone 'America/Sao_Paulo')::date;
  if v.start_date<=today and(first_day<>v.start_date or last_day<least(v.end_date,today-1)) then raise exception 'A correção não pode apagar dias já gozados nem mudar o início de férias já iniciadas.'; end if;
$target$;
begin
 select pg_get_functiondef('private.people_control_vacation(uuid,jsonb,integer)'::regprocedure) into body;
 if md5(body)<>'4d0ece989e5d3cd8be3e7bfdbc3e272f' or (length(body)-length(replace(body,target,'')))/length(target)<>1 then raise exception 'PEOPLE_IMPORTED_DATES_PATCH_DRIFT'; end if;
 changed:=replace(body,target,'  -- Pending imported facts may have incorrect historical dates; every correction is audited.'||chr(10));
 changed:=replace(changed,' correction_reason text; today date;',' correction_reason text;');
 execute changed;
end $patch$;
