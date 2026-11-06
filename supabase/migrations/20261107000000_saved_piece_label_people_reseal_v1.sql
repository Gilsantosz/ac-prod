-- Correção: private.saved_piece_label_people_v1 (diretório de pessoas das
-- etiquetas salvas) conferia md5 antigos de can_view_order_consultation(),
-- ws_requested_sector() e sector_can_read(uuid) e respondia sempre
-- SAVED_PIECE_LABELS_DIRECTORY_SOURCE_DRIFT. A regra copiada no helper (perfil
-- ativo; admin ou permissão de consulta; vínculo a setor ativo) foi conferida e
-- continua igual às três funções atuais; só os selos são renovados para as
-- definições vigentes. Continua falhando fechado se alguma delas mudar de novo.
SET LOCAL lock_timeout='3s';
DO $migration$
DECLARE
  fn regprocedure := 'private.saved_piece_label_people_v1(uuid,uuid[],integer,integer)'::regprocedure;
  d text := pg_get_functiondef(fn);
  acl text;
  old_cv constant text := '81747225a5165a66104b9216bb07a6b5';
  old_ws constant text := 'f536a58c3268f186082c00e9173f7930';
  old_sc constant text := 'baddc672517c00eacdc9c56a76ba7582';
  new_cv text := md5(pg_get_functiondef('public.can_view_order_consultation()'::regprocedure));
  new_ws text := md5(pg_get_functiondef('private.ws_requested_sector()'::regprocedure));
  new_sc text := md5(pg_get_functiondef('private.sector_can_read(uuid)'::regprocedure));
BEGIN
  IF position(old_cv in d)=0 AND position(new_cv in d)>0 AND position(new_ws in d)>0 AND position(new_sc in d)>0 THEN
    RETURN; -- já renovado
  END IF;
  IF position(''''||old_cv||'''' in d)=0 OR position(''''||old_ws||'''' in d)=0 OR position(''''||old_sc||'''' in d)=0 THEN
    RAISE EXCEPTION 'SAVED_LABEL_PEOPLE_SOURCE_CHANGED';
  END IF;
  SELECT proacl::text INTO acl FROM pg_proc WHERE oid=fn;
  d := replace(replace(replace(d, ''''||old_cv||'''', ''''||new_cv||''''), ''''||old_ws||'''', ''''||new_ws||''''), ''''||old_sc||'''', ''''||new_sc||'''');
  EXECUTE d;
  IF (SELECT proacl::text FROM pg_proc WHERE oid=fn) IS DISTINCT FROM acl THEN
    RAISE EXCEPTION 'SAVED_LABEL_PEOPLE_ACL_CHANGED';
  END IF;
END
$migration$;
