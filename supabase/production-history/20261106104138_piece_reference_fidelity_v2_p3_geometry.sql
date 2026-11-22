-- Migration aplicada em produção (ac-prod) sem arquivo no repositório.
-- Exportada de supabase_migrations.schema_migrations.statements em 2026-11-22.
-- Versão 20261106104138 / nome piece_reference_fidelity_v2_p3_geometry. Registro histórico: NÃO reaplicar.

CREATE FUNCTION private.piece_technical_number_v2(v jsonb,positive boolean DEFAULT false) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
BEGIN
 IF jsonb_typeof(v) IS DISTINCT FROM 'number' THEN RETURN false; END IF;
 RETURN abs((v#>>'{}')::numeric)<=100000 AND (NOT positive OR (v#>>'{}')::numeric>0);
END $$;
CREATE FUNCTION private.piece_technical_source_v2(v jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT CASE jsonb_typeof(v) WHEN 'string' THEN length(btrim(v#>>'{}'))>0
 WHEN 'object' THEN coalesce(v->'manual'='true'::jsonb,false) OR EXISTS(SELECT 1 FROM unnest(ARRAY['file_id','hash','name','manual']) key WHERE jsonb_typeof(v->key)='string' AND length(btrim(v->>key))>0)
 ELSE false END
$$;
CREATE FUNCTION private.piece_technical_cross_v2(a jsonb,b jsonb,c jsonb) RETURNS numeric
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ((b->>0)::numeric-(a->>0)::numeric)*((c->>1)::numeric-(a->>1)::numeric)
      -((b->>1)::numeric-(a->>1)::numeric)*((c->>0)::numeric-(a->>0)::numeric)
$$;
CREATE FUNCTION private.piece_technical_on_segment_v2(a jsonb,b jsonb,c jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT abs(private.piece_technical_cross_v2(a,b,c))<0.000000001
 AND (c->>0)::numeric BETWEEN least((a->>0)::numeric,(b->>0)::numeric) AND greatest((a->>0)::numeric,(b->>0)::numeric)
 AND (c->>1)::numeric BETWEEN least((a->>1)::numeric,(b->>1)::numeric) AND greatest((a->>1)::numeric,(b->>1)::numeric)
$$;
CREATE FUNCTION private.piece_technical_segments_cross_v2(a jsonb,b jsonb,c jsonb,d jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT private.piece_technical_cross_v2(a,b,c)*private.piece_technical_cross_v2(a,b,d)<0
 AND private.piece_technical_cross_v2(c,d,a)*private.piece_technical_cross_v2(c,d,b)<0
 OR private.piece_technical_on_segment_v2(a,b,c) OR private.piece_technical_on_segment_v2(a,b,d)
 OR private.piece_technical_on_segment_v2(c,d,a) OR private.piece_technical_on_segment_v2(c,d,b)
$$;
CREATE FUNCTION private.piece_technical_path_v2(points jsonb,min_points integer DEFAULT 2) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
 IF jsonb_typeof(points) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
 IF jsonb_array_length(points) NOT BETWEEN min_points AND 128 THEN RETURN false; END IF;
 FOR p IN SELECT value FROM jsonb_array_elements(points) LOOP
  IF jsonb_typeof(p) IS DISTINCT FROM 'array' THEN RETURN false; END IF;
  IF jsonb_array_length(p)<>2 OR NOT private.piece_technical_number_v2(p->0) OR NOT private.piece_technical_number_v2(p->1) THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
CREATE FUNCTION private.piece_technical_polygon_v2(path jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE points jsonb:=path; n integer; i integer; j integer; area numeric:=0;
BEGIN
 IF NOT private.piece_technical_path_v2(points,3) THEN RETURN false; END IF;
 n:=jsonb_array_length(points);
 IF n>3 AND points->0=points->(n-1) THEN points:=points-(n-1); n:=n-1; END IF;
 IF (SELECT count(DISTINCT value) FROM jsonb_array_elements(points))<>n THEN RETURN false; END IF;
 FOR i IN 0..n-1 LOOP
  area:=area+(points->i->>0)::numeric*(points->((i+1)%n)->>1)::numeric-(points->i->>1)::numeric*(points->((i+1)%n)->>0)::numeric;
  FOR j IN i+1..n-1 LOOP
   IF j<=i OR j=i+1 OR (i=0 AND j=n-1) THEN CONTINUE; END IF;
   IF private.piece_technical_segments_cross_v2(points->i,points->((i+1)%n),points->j,points->((j+1)%n)) THEN RETURN false; END IF;
  END LOOP;
 END LOOP;
 -- Numerical degeneracy thresholds match the visual polygon validator.
 -- They are not manufacturing tolerances or a machining accuracy guarantee.
 RETURN abs(area/2)>=0.00000001;
END $$;
CREATE FUNCTION private.piece_technical_segment_in_face_v2(a jsonb,b jsonb,w numeric,h numeric) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE first_t numeric:=0; last_t numeric:=1; dx numeric:=(b->>0)::numeric-(a->>0)::numeric;
 dy numeric:=(b->>1)::numeric-(a->>1)::numeric; pair numeric[]; ratio numeric;
BEGIN
 FOREACH pair SLICE 1 IN ARRAY ARRAY[[-dx,(a->>0)::numeric],[dx,w-(a->>0)::numeric],[-dy,(a->>1)::numeric],[dy,h-(a->>1)::numeric]] LOOP
  IF pair[1]=0 THEN IF pair[2]<0 THEN RETURN false; END IF; CONTINUE; END IF;
  ratio:=pair[2]/pair[1];
  IF pair[1]<0 THEN first_t:=greatest(first_t,ratio); ELSE last_t:=least(last_t,ratio); END IF;
  IF first_t>last_t THEN RETURN false; END IF;
 END LOOP;
 RETURN true;
END $$;
