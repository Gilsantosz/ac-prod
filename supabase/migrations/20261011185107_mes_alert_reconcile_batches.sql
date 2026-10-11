-- Auth, sector, global-cell and page checks remain in the existing reconciler.
-- Incomplete batches retain every existing signature. Only the final successful
-- batch can normalize conditions absent from the complete client diagnostic.
CREATE FUNCTION public.reconcile_mes_alert_batch_v1(p_alerts jsonb,p_active_signatures text[],p_complete boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog AS $$
DECLARE signatures text[]:=coalesce(p_active_signatures,'{}'); BEGIN
 IF jsonb_typeof(p_alerts) IS DISTINCT FROM 'array' OR jsonb_array_length(p_alerts)>50 THEN RAISE EXCEPTION 'ALERT_BATCH_INVALID'; END IF;
 IF p_complete IS NOT TRUE THEN
  SELECT signatures||coalesce(array_agg(signature),'{}') INTO signatures FROM public.alert_logs WHERE source='mes_diagnostic';
 END IF;
 RETURN public.reconcile_mes_alerts(p_alerts,signatures);
END $$;
REVOKE ALL ON FUNCTION public.reconcile_mes_alert_batch_v1(jsonb,text[],boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.reconcile_mes_alert_batch_v1(jsonb,text[],boolean) TO authenticated;
