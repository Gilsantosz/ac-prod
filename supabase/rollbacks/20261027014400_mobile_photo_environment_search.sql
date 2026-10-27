DO $patch$
DECLARE body text; anchor text;
BEGIN
 body:=pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure);
 IF md5(body)<>'7eb5888765493dad0d5413c08ebd0e13' THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_ROLLBACK_DRIFT'; END IF;
 anchor:=$old$   AND (NOT($2?'environment') OR NOT EXISTS(SELECT 1 FROM unnest(private.mobile_piece_search_terms_v1($2->>'environment')) cue WHERE strpos(private.mobile_piece_search_normalize_v1(p.environment),cue)=0))
$old$;
 IF (length(body)-length(replace(body,anchor,'')))<>length(anchor) THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_ROLLBACK_ANCHOR'; END IF;
 body:=replace(body,anchor,'');
 body:=replace(body,$old$'name','customer','environment','color','material'$old$,$new$'name','customer','color','material'$new$);
 body:=replace(body,$old$p.piece_name,p.description,p.environment,p.material,p.color$old$,$new$p.piece_name,p.description,p.material,p.color$new$);
 body:=replace(body,$old$p.piece_name,p.description,p.environment,
$old$,$new$p.piece_name,p.description,
$new$);
 EXECUTE body;
 IF md5(pg_get_functiondef('public.search_mobile_pieces_v1(text,jsonb,integer,integer)'::regprocedure))<>'981ca7f0ab2cf9aa1795535a2459d09c' THEN RAISE EXCEPTION 'MOBILE_PHOTO_SEARCH_RESTORE_MISMATCH'; END IF;
END $patch$;
NOTIFY pgrst,'reload schema';
