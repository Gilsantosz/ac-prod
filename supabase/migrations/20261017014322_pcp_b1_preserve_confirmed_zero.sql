begin;
-- Capture the input before the legacy metric fallback can turn zero into one.
do $migration$
declare definition text;
begin
 select pg_get_functiondef('public.enrich_production_entry_metric()'::regprocedure) into definition;
 if strpos(definition,'coalesce(NEW.edge_meters,0)=0 AND coalesce(NEW.realized_quantity,0)=0')=0 then
   raise exception 'Unexpected B1 zero guard';
 end if;
 definition:=replace(definition,E'DECLARE\n',E'DECLARE\n  v_pcp_input_edge numeric := NEW.edge_meters;\n');
 definition:=replace(definition,'coalesce(NEW.edge_meters,0)=0 AND coalesce(NEW.realized_quantity,0)=0',
   'coalesce(v_pcp_input_edge,0)=0 AND coalesce(NEW.realized_quantity,0)=0');
 execute definition;
end $migration$;
commit;
