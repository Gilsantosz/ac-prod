-- Add the legible label's environment to the same bounded, invoker-secured search.
DO $patch$
DECLARE body text; anchor text; replacement text;
BEGIN
 body:=pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure);
 IF md5(body)<>'981ca7f0ab2cf9aa1795535a2459d09c' THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_FUNCTION_DRIFT'; END IF;
 anchor:=$old$'name','customer','color','material'$old$;
 IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*2 THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_FILTER_ANCHOR'; END IF;
 body:=replace(body,anchor,$new$'name','customer','environment','color','material'$new$);
 anchor:=$old$p.piece_name,p.description,p.material,p.color$old$;
 IF (length(body)-length(replace(body,anchor,'')))<>length(anchor)*3 THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_ENVIRONMENT_ANCHOR'; END IF;
 body:=replace(body,anchor,$new$p.piece_name,p.description,p.environment,p.material,p.color$new$);
 anchor:=$old$p.piece_name,p.description,
$old$;
 IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_TEXT_ANCHOR'; END IF;
 body:=replace(body,anchor,$new$p.piece_name,p.description,p.environment,
$new$);
 anchor:=$old$   AND (NOT($2?'material') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'material')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.material),cue)=0))$old$;
 replacement:=$new$   AND (NOT($2?'environment') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'environment')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.environment),cue)=0))
   AND (NOT($2?'material') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'material')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.material),cue)=0))$new$;
 IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_PREDICATE_ANCHOR'; END IF;
 body:=replace(body,anchor,replacement); EXECUTE body;
END $patch$;
NOTIFY pgrst,'reload schema';
