CREATE OR REPLACE FUNCTION public.get_gamification_production_v1(p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
 SET statement_timeout TO '8s'
AS $function$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT EXISTS(SELECT 1 FROM sector_workspace.profiles WHERE id=auth.uid() AND active IS TRUE)
   OR NOT coalesce(public.has_permission('view_dashboards'),false) THEN
   RAISE EXCEPTION 'Sem autorização para visualizar a Gamificação.' USING ERRCODE='42501';
 END IF;
 IF p_from IS NULL OR p_to IS NULL OR p_to<=p_from OR p_to-p_from>31 THEN
   RAISE EXCEPTION 'Selecione um mês válido (até 31 dias).' USING ERRCODE='22023';
 END IF;
 -- production_entries is the only quantitative ledger; scans are joined for
 -- attribution, never UNIONed into its quantities. All reads keep existing RLS.
 WITH candidate_teams AS MATERIALIZED (SELECT * FROM sector_workspace.collection_work_teams), facts AS MATERIALIZED (
  SELECT p.id,p.cell,p.shift,p.date,p.created_at,q->>'unit' AS unit,(q->>'quantity')::numeric AS quantity,
   coalesce(t.member_ids,CASE WHEN p.operator_id IS NOT NULL THEN ARRAY[p.operator_id] ELSE '{}'::uuid[] END) AS member_ids,
   coalesce(t.members,CASE WHEN p.operator_id IS NOT NULL THEN jsonb_build_array(jsonb_build_object('operator_id',p.operator_id,'name',coalesce(nullif(p.operator_name_snapshot,''),nullif(p.operator,''),'Operador identificado'))) ELSE '[]'::jsonb END) AS members,
   t.id AS team_id
  FROM sector_workspace.production_entries p
  CROSS JOIN LATERAL public.gamification_quantity_v1(jsonb_populate_record(NULL::public.production_entries, to_jsonb(p))) q
  LEFT JOIN LATERAL (SELECT e.operator_session_id FROM sector_workspace.production_collection_events e WHERE e.client_event_id=p.client_event_id AND EXISTS (SELECT 1 FROM candidate_teams ct WHERE ct.leader_operator_id=p.operator_id AND lower(btrim(ct.cell_name))=lower(btrim(p.cell))) LIMIT 1) e ON true
  LEFT JOIN LATERAL (SELECT r.metadata FROM sector_workspace.manual_production_records r WHERE r.production_entry_id=p.id AND EXISTS (SELECT 1 FROM candidate_teams ct WHERE ct.leader_operator_id=p.operator_id AND lower(btrim(ct.cell_name))=lower(btrim(p.cell))) ORDER BY r.created_at,r.id LIMIT 1) m ON true
  LEFT JOIN candidate_teams t ON t.operator_session_id=coalesce(e.operator_session_id,CASE WHEN coalesce(m.metadata->>'operator_session_id','') ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN (m.metadata->>'operator_session_id')::uuid END)
    AND lower(btrim(t.cell_name))=lower(btrim(p.cell)) AND t.leader_operator_id=p.operator_id
  WHERE p.date>=p_from AND p.date<p_to AND coalesce(p.approval_status,'valid') IN('','valid')
 ), grouped AS (
  SELECT lower(regexp_replace(btrim(cell),'\s+',' ','g')) AS cell_key,min(cell) AS cell,unit,member_ids,
    (jsonb_agg(members ORDER BY created_at DESC,id DESC))->0 AS members,
    sum(quantity) AS quantity,count(*) AS entry_count,min(date) AS first_date,max(date) AS last_date,
    count(DISTINCT team_id) AS sessions
  FROM facts GROUP BY lower(regexp_replace(btrim(cell),'\s+',' ','g')),unit,member_ids
 )
 SELECT jsonb_build_object('groups',coalesce((SELECT jsonb_agg(to_jsonb(g) ORDER BY g.cell,g.unit,g.member_ids) FROM grouped g),'[]'::jsonb),
   'active_teams',coalesce((SELECT jsonb_agg(jsonb_build_object('id',t.id,'cell',t.cell_name,'machine',t.machine_name,'members',t.members,'shift',t.shift,'started_at',t.started_at,'expires_at',t.expires_at) ORDER BY t.cell_name,t.started_at)
      FROM sector_workspace.collection_work_teams t WHERE t.cell_id IS NOT NULL AND t.ended_at IS NULL AND t.expires_at>clock_timestamp()),'[]'::jsonb),
   'from',p_from,'to',p_to,'generated_at',clock_timestamp(),'attribution_policy','equal_share_v1') INTO result;
 RETURN result;
END;
$function$
