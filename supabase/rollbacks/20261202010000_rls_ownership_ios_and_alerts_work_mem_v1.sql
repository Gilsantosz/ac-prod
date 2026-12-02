alter function public.get_mes_dashboard_alerts_v1(jsonb) reset work_mem;
drop index concurrently if exists private.ws_ownership_lots_ios_idx;
drop index concurrently if exists private.ws_ownership_alert_logs_ios_idx;
drop index concurrently if exists private.ws_ownership_pieces_ios_idx;
