-- Detalhe e situação da peça na coleta: o caminho rápido volta a valer, agora com a regra de lotes atual.
-- Ele estava desligado na produção (o contrato não reconhecia a nova current_profile_readable_order_ids) e cada
-- leitura recalculava todos os lotes do usuário: ~270 ms sozinha, mais de 1 s com a fábrica cheia.
-- Só renovar o contrato esconderia peças: a cópia da regra dentro do caminho rápido não conhecia os lotes
-- planejados ainda sem leitura (official_completed_lot_read_scope). Aqui a cópia sai: o caminho rápido chama a
-- própria regra atual, derivada do texto dela e limitada aos lotes das peças pedidas. Nenhum acesso muda.
BEGIN;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $piece_scope$
DECLARE
 point_oid regprocedure:='private.get_collection_piece_statuses_point_v1(uuid[])'::regprocedure;
 rule_oid regprocedure:='private.current_profile_readable_lot_ids_uncached_v1()'::regprocedure;
 point_def text; rule_def text; among_def text; point_meta jsonb; first_at integer; last_at integer;
 status_before jsonb; status_after jsonb; details_before jsonb; details_after jsonb; drift text; pair text[];
 known constant text[]:=ARRAY['private.current_profile_readable_lot_ids_among_v1(uuid[])','private.ws_orders_in_requested_sector_v1(uuid[])'];
BEGIN
 IF current_user<>'postgres' OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'PIECE_SCOPE_AUTHORITY_DRIFT'; END IF;
 SELECT pg_get_functiondef(p.oid),to_jsonb(p)-'prosrc' INTO STRICT point_def,point_meta FROM pg_proc p WHERE p.oid=point_oid;
 IF md5(point_def)='a930d6015c8f822aed62e429899d2b41' AND private.collection_piece_status_contract_valid_v1()
  AND private.collection_piece_details_contract_valid_v1() THEN RETURN; END IF;
 rule_def:=pg_get_functiondef(rule_oid);
 -- Só as versões lidas e revisadas uma a uma; qualquer outra cancela.
 IF md5(point_def) IS DISTINCT FROM '7b02360e753fe710bc3551820b696e0c'
 OR md5(rule_def) IS DISTINCT FROM '75fecd5fd1c60d6a927dce38164708f7'
 OR md5(pg_get_functiondef('public.current_profile_readable_lot_ids()'::regprocedure)) IS DISTINCT FROM 'bcab3a1136b21b58c34b8d5b9de2ed48'
 OR md5(pg_get_functiondef('public.current_profile_readable_order_ids()'::regprocedure)) IS DISTINCT FROM 'cd4dae95ab7ca24df061de90a3a6b22f'
 OR md5(pg_get_functiondef('private.ws_orders_in_requested_sector_v1(uuid[])'::regprocedure)) IS DISTINCT FROM 'c79f30ebae3d5b1e08052e1b2ed7db40'
 THEN RAISE EXCEPTION 'PIECE_SCOPE_SOURCE_DRIFT'; END IF;

 -- 1. A regra atual, limitada aos lotes pedidos. Cada trecho aparece uma única vez no texto original.
 among_def:=rule_def;
 FOREACH pair SLICE 1 IN ARRAY ARRAY[
  ['private.current_profile_readable_lot_ids_uncached_v1()','private.current_profile_readable_lot_ids_among_v1(p_lots uuid[])'],
  ['RETURN QUERY SELECT id FROM sector_workspace.production_lots;','RETURN QUERY SELECT id FROM sector_workspace.production_lots WHERE id=ANY(p_lots);'],
  ['production_order_id,order_id FROM sector_workspace.production_lots)','production_order_id,order_id FROM sector_workspace.production_lots WHERE id=ANY(p_lots))'],
  ['FROM sector_workspace.production_entries WHERE cell=ANY(allowed_cells))','FROM sector_workspace.production_entries WHERE cell=ANY(allowed_cells) AND production_order_id IN (SELECT coalesce(production_order_id,order_id) FROM scoped_lots))'],
  ['WHERE item.current_cell=ANY(allowed_cells)','WHERE item.current_cell=ANY(allowed_cells) AND item.lot_id=ANY(p_lots)'],
  ['WHERE route.cell_name=ANY(allowed_cells)','WHERE route.cell_name=ANY(allowed_cells) AND route.lot_id=ANY(p_lots)'],
  ['WHERE reading.cell_name=ANY(allowed_cells)','WHERE reading.cell_name=ANY(allowed_cells) AND reading.lot_id=ANY(p_lots)'],
  ['WHERE event.cell_name=ANY(allowed_cells)','WHERE event.cell_name=ANY(allowed_cells) AND event.lot_id=ANY(p_lots)']] LOOP
  IF (length(among_def)-length(replace(among_def,pair[1],'')))<>length(pair[1]) THEN RAISE EXCEPTION 'PIECE_SCOPE_FRAGMENT_DRIFT %',pair[1]; END IF;
  among_def:=replace(among_def,pair[1],pair[2]);
 END LOOP;
 EXECUTE among_def;
 REVOKE ALL ON FUNCTION private.current_profile_readable_lot_ids_among_v1(uuid[]) FROM PUBLIC,anon,authenticated,service_role;

 -- 2. O caminho rápido usa a regra acima no lugar da cópia antiga; o resto do texto não muda.
 first_at:=strpos(point_def,E'accessible AS MATERIALIZED (\n'); last_at:=strpos(point_def,E'),\nallowed_orders AS MATERIALIZED (');
 IF first_at=0 OR last_at<first_at OR md5(substr(point_def,first_at,last_at-first_at)) IS DISTINCT FROM '46270818664069241fc8dc61bb7aa0a5' THEN
  RAISE EXCEPTION 'PIECE_SCOPE_POINT_FRAGMENT_DRIFT'; END IF;
 EXECUTE left(point_def,first_at-1)
  ||E'accessible AS MATERIALIZED (\n SELECT lot.id FROM private.current_profile_readable_lot_ids_among_v1(ARRAY(SELECT c.id FROM candidate_lots c)) lot(id)\n'
  ||substr(point_def,last_at);
 IF md5(pg_get_functiondef(point_oid)) IS DISTINCT FROM 'a930d6015c8f822aed62e429899d2b41'
 OR md5(pg_get_functiondef('private.current_profile_readable_lot_ids_among_v1(uuid[])'::regprocedure)) IS DISTINCT FROM 'afee26ee5cb67668659f70c2fbf8516f'
 OR (SELECT to_jsonb(p)-'prosrc' FROM pg_proc p WHERE p.oid=point_oid) IS DISTINCT FROM point_meta THEN RAISE EXCEPTION 'PIECE_SCOPE_POSTFLIGHT_DRIFT'; END IF;

 -- 3. Contrato da situação: a única diferença aceita é a função de pedidos revisada acima.
 SELECT contract INTO STRICT status_before FROM private.collection_piece_status_scope_contract_v1 WHERE singleton FOR UPDATE;
 SELECT string_agg(f->>'signature',', ' ORDER BY f->>'signature') INTO drift
 FROM jsonb_array_elements(status_before->'functions') f LEFT JOIN pg_proc p ON p.oid=to_regprocedure(f->>'signature')
 WHERE f-'acl' IS DISTINCT FROM jsonb_build_object('signature',f->>'signature','body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile)
 -- Permissões comparadas como conjunto: a cópia para a Hostinger regravou algumas em outra ordem, sem mudar nenhuma.
 OR (SELECT array_agg(a ORDER BY a) FROM jsonb_array_elements_text(CASE jsonb_typeof(f->'acl') WHEN 'array' THEN f->'acl' ELSE '[]' END) a)
  IS DISTINCT FROM (SELECT array_agg(a::text ORDER BY a::text) FROM unnest(p.proacl) a);
 IF drift IS NOT NULL AND drift<>'public.current_profile_readable_order_ids()' THEN RAISE EXCEPTION 'PIECE_SCOPE_CONTRACT_DRIFT %',drift; END IF;
 SELECT jsonb_set(status_before,'{functions}',jsonb_agg(jsonb_build_object('signature',v.signature,'body_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'acl',p.proacl,'config',p.proconfig,'definer',p.prosecdef,'volatility',p.provolatile) ORDER BY v.signature)) INTO status_after
 FROM (SELECT f->>'signature' signature FROM jsonb_array_elements(status_before->'functions') f UNION SELECT unnest(known)) v JOIN pg_proc p ON p.oid=to_regprocedure(v.signature);
 UPDATE private.collection_piece_status_scope_contract_v1 SET contract=status_after,
  envelope=(SELECT jsonb_agg(CASE WHEN e->>'signature'=point_signature THEN jsonb_set(e,'{body_md5}',to_jsonb('a930d6015c8f822aed62e429899d2b41'::text)) ELSE e END ORDER BY n)
   FROM jsonb_array_elements(envelope) WITH ORDINALITY x(e,n),(SELECT 'private.get_collection_piece_statuses_point_v1(uuid[])') s(point_signature)) WHERE singleton;

 -- 4. Contrato dos detalhes: muda só a impressão do caminho rápido.
 SELECT contract INTO STRICT details_before FROM private.collection_piece_details_contract_v1 WHERE singleton FOR UPDATE;
 SELECT jsonb_agg(CASE WHEN f->>'signature'='private.get_collection_piece_statuses_point_v1(uuid[])' THEN jsonb_set(f,'{body_md5}',to_jsonb('a930d6015c8f822aed62e429899d2b41'::text)) ELSE f END ORDER BY n)
 INTO details_after FROM jsonb_array_elements(details_before) WITH ORDINALITY x(f,n);
 UPDATE private.collection_piece_details_contract_v1 SET contract=details_after WHERE singleton;

 IF NOT private.collection_piece_status_contract_valid_v1() OR NOT private.collection_piece_details_contract_valid_v1()
 OR NOT coalesce(private.file_job_context_trusted_v1(),false) THEN RAISE EXCEPTION 'PIECE_SCOPE_CONTRACT_STILL_INVALID'; END IF;
 INSERT INTO private.file_job_contract_journal_v1(name,before_snapshot,after_snapshot)
 VALUES('collection_piece_lot_scope_current_v1',jsonb_build_object('definition',point_def,'status_contract',status_before,'details_contract',details_before),
  jsonb_build_object('definition_md5','a930d6015c8f822aed62e429899d2b41','status_contract',status_after,'details_contract',details_after))
 ON CONFLICT (name) DO UPDATE SET before_snapshot=excluded.before_snapshot,after_snapshot=excluded.after_snapshot;
END $piece_scope$;
COMMIT;
