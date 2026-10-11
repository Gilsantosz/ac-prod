-- Revert the batch caller first; keep the original reconciler and all alerts.
REVOKE EXECUTE ON FUNCTION public.reconcile_mes_alert_batch_v1(jsonb,text[],boolean) FROM authenticated;
