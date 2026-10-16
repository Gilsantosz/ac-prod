-- Only unlabelled routed panels/strips follow the explicit order in AA.
-- Other existing import paths retain their canonical ordering.
DO $patch$
DECLARE
  v_definition text := pg_get_functiondef('public.commit_pcp_import(uuid,text,text,text,text,text,integer,jsonb,boolean)'::regprocedure);
  v_old text := $old$    v_route_steps := public.parse_pcp_route_tokens(v_route);$old$;
  v_new text := $new$    v_route_steps := public.parse_pcp_route_tokens(v_route);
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
  IF md5(v_definition) <> '56e3462492a7ef18881a531ea725476b'
    OR length(v_definition)-length(replace(v_definition,v_old,'')) <> length(v_old) THEN
    RAISE EXCEPTION 'PCP_IMPORT_SOURCE_CHANGED';
  END IF;
  EXECUTE replace(v_definition,v_old,v_new);
END;
$patch$;
