-- Desfaz 20261107000000: volta os selos antigos (o diretório volta a responder
-- SAVED_PIECE_LABELS_DIRECTORY_SOURCE_DRIFT).
DO $rollback$
DECLARE
  fn regprocedure := 'private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)'::regprocedure;
  d text := pg_get_functiondef(fn);
  cur_cv text := md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure));
  cur_ws text := md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure));
  cur_sc text := md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure));
BEGIN
  IF position('''81747225a5165a66104b9216bb07a6b5''' in d)>0 THEN RETURN; END IF;
  d := replace(replace(replace(d, ''''||cur_cv||'''', '''81747225a5165a66104b9216bb07a6b5'''),
    ''''||cur_ws||'''', '''f536a58c3268f186082c00e9173f7930'''), ''''||cur_sc||'''', '''baddc672517c00eacdc9c56a76ba7582''');
  EXECUTE d;
END
$rollback$;
