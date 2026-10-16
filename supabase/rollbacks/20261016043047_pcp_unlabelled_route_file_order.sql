-- Restore the previous function only if the exact ordered block is present.
DO $rollback$
DECLARE
 v_definition text := pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure);
 v_original text := $old$    v_route_steps := public.parse_pcp_route_tokens(v_route);$old$;
 v_ordered text := $new$    v_route_steps := public.parse_pcp_route_tokens(v_route);
    IF v_routed_without_label THEN
      -- Preserve file order, including Rasgo before Usinagem when specified.
      SELECT array_agg(stage ORDER BY first_position) || ARRAY['separation','packaging']::text[]
      INTO v_route_steps
      FROM (
        SELECT stage, min(token.position) AS first_position
        FROM unnest(regexp_split_to_array(
          replace(replace(replace(upper(v_route), 'USI ESPECIAL','USIESPECIAL'),
            'PORTA JOIAS','PORTAJOIAS'),'RASGO FREGGIO','RASGOFREGGIO'),
          '[[:space:],;/+-]+')) WITH ORDINALITY token(value,position)
        CROSS JOIN LATERAL unnest(public.parse_pcp_route_tokens(token.value)) step(stage)
        WHERE stage NOT IN ('separation','packaging')
        GROUP BY stage
      ) ordered_file_route;
    END IF;$new$;
BEGIN
 IF length(v_definition)-length(replace(v_definition,v_ordered,'')) <> length(v_ordered) THEN RAISE EXCEPTION 'PCP_IMPORT_SOURCE_CHANGED'; END IF;
 EXECUTE replace(v_definition,v_ordered,v_original);
END;
$rollback$;
