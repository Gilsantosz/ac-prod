insert into public.alert_logs(cell,severity,resolved,metadata,signature,message,triggered_at) select 'Corte','critical',false,'{"type":"stuck_pieces_group","piece_count":2,"customer_name":"Cliente sintético"}','stuck_pieces_group:test','Teste sintético',now() from generate_series(1,22000);
set role authenticated;
do $$ declare payload jsonb; n bigint; begin
 payload := public.get_mes_dashboard_summary_v1('{}');
 select sum((v->>'_count')::bigint) into n from jsonb_array_elements(payload->'groups') v;
 if n <> 33000 then raise exception 'RLS/count failed: %',n; end if;
 if jsonb_array_length(payload->'groups') <> 1 then raise exception 'Aggregation failed'; end if;
 if public.get_mes_dashboard_summary_v1('{"cell":"Bordo"}')->'groups' <> '[]'::jsonb then raise exception 'Forbidden sector exposed'; end if;
 if (select count(*) from public.get_mes_dashboard_alerts_v1('{"search":"cliente sintético"}')) <> 33000 then raise exception 'Metadata semantic search failed'; end if;
 if (select count(*) from public.get_mes_dashboard_alerts_v1('{"resolved":true}')) <> 0 then raise exception 'Status filter failed'; end if;
 if (select count(*) from (select * from public.get_mes_dashboard_alerts_v1('{}') order by triggered_at,id limit 40 offset 40) p) <> 40 then raise exception 'Pagination failed'; end if;
 if exists(select 1 from pg_proc where proname in ('get_mes_dashboard_summary_v1','get_mes_dashboard_alerts_v1') and prosecdef) then raise exception 'Security definer found'; end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.get_mes_dashboard_summary_v1(jsonb)','execute') then raise exception 'Anon execute granted'; end if;
 if has_function_privilege('anon','public.get_mes_dashboard_alerts_v1(jsonb)','execute') then raise exception 'Anon execute granted'; end if;
end $$;
