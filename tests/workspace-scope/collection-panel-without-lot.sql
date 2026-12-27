-- Prova do painel da coleta numa célula cujo lote foi excluído (migração 20261217141000).
-- Só em banco LOCAL montado por tests/load/fabrica/montar-local.sh, com a migração aplicada e peças importadas; tudo é desfeito no fim:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 18102 -U supabase_admin -d postgres -X -At -F ' | ' -v ON_ERROR_STOP=1 -f <este arquivo>
-- Com lote ativo, ou com lote pedido pela tela, a resposta tem de ser idêntica à de antes. Sem lote, os indicadores ficam em branco.
\set QUIET on
BEGIN;
SET LOCAL statement_timeout='300s';
CREATE TEMP TABLE perfis(apelido text,perfil uuid);
INSERT INTO perfis SELECT 'administrador',(SELECT p.id FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.role='admin' AND p.active ORDER BY p.created_at LIMIT 1);
INSERT INTO perfis SELECT 'operador',p.id FROM public.profiles p JOIN auth.users u ON u.id=p.id JOIN public.sector_profiles s ON s.profile_id=p.id AND s.sector_id=(SELECT id FROM public.sectors WHERE name='LSM') WHERE p.role='operator' AND p.active ORDER BY p.created_at,p.id LIMIT 1;
CREATE TEMP TABLE lotes AS SELECT row_number() OVER () n,x.* FROM (SELECT p.lot_id,p.pcp_import_batch_id lote_geral,l.lot_code,b.general_lot_code FROM public.production_pieces p JOIN public.production_lots l ON l.id=p.lot_id JOIN public.promob_import_batches b ON b.id=p.pcp_import_batch_id
 WHERE EXISTS(SELECT 1 FROM private.ws_ownership w JOIN public.sectors s ON s.id=w.sector_id AND s.name='LSM' WHERE w.relation_name='production_lots' AND w.resource_id=p.lot_id::text) GROUP BY 1,2,3,4 ORDER BY count(*) DESC,p.lot_id LIMIT 3) x;
SET LOCAL session_replication_role=replica;
DELETE FROM public.production_cell_active_contexts;
CREATE TEMP TABLE situacoes(situacao text,celula text,lote_geral uuid,lote uuid,ha_contexto boolean,codigo text);
INSERT INTO situacoes SELECT v.situacao,c.name,CASE WHEN v.geral THEN l.lote_geral END,CASE WHEN v.lote THEN l.lot_id END,v.contexto,l.general_lot_code
 FROM (VALUES('lote e lote geral','cut',true,true,true),('só lote geral','edge',true,false,true),('só lote do cliente','drill',false,true,true),('lote excluído','separation',false,false,true),('nunca leu','packaging',false,false,false)) v(situacao,etapa,geral,lote,contexto)
 JOIN LATERAL (SELECT * FROM public.cells c WHERE c.active AND public.normalize_replacement_step_code(c.name)=v.etapa ORDER BY c.name LIMIT 1) c ON true JOIN lotes l ON l.n=1;
INSERT INTO public.production_cell_active_contexts(id,cell_id,cell_name,step_code,active_lot_id,active_lot_code,active_pcp_import_batch_id,active_general_lot_code,last_event_occurred_at,state_version)
 SELECT md5(s.situacao)::uuid,c.id,c.name,public.normalize_replacement_step_code(c.name),s.lote,l.lot_code,s.lote_geral,s.codigo,now(),7 FROM situacoes s JOIN public.cells c ON c.name=s.celula JOIN lotes l ON l.n=1 WHERE s.ha_contexto;
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) SELECT 'production_cell_active_contexts',md5(situacao)::uuid::text,(SELECT id FROM public.sectors WHERE name='LSM'),'linked' FROM situacoes WHERE ha_contexto ON CONFLICT DO NOTHING;
SET LOCAL session_replication_role=origin;
CREATE TEMP TABLE respostas(rodada text,perfil text,situacao text,pedido text,resposta jsonb,ms numeric);
GRANT ALL ON respostas,perfis,situacoes,lotes TO authenticated;
CREATE FUNCTION pg_temp.rodada(nome text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE p record; s record; q record; r jsonb; t timestamptz;
BEGIN
 FOR p IN SELECT * FROM perfis LOOP FOR s IN SELECT * FROM situacoes LOOP
  FOR q IN SELECT 'nenhum' pedido,NULL::uuid geral,NULL::uuid lote UNION ALL SELECT 'lote geral',lote_geral,NULL FROM lotes WHERE n=2 UNION ALL SELECT 'lote do cliente',NULL,lot_id FROM lotes WHERE n=3 UNION ALL SELECT 'os dois',lote_geral,lot_id FROM lotes WHERE n=1 LOOP
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',p.perfil,'role','authenticated','aud','authenticated')::text,true),
    set_config('request.headers',jsonb_build_object('x-client-info','acprod-workspace/1/'||(SELECT id FROM public.sectors WHERE name='LSM'))::text,true);
   SET LOCAL ROLE authenticated; t:=clock_timestamp();
   BEGIN r:=public.get_collection_dashboard_snapshot_v2(s.celula,NULL,NULL,q.geral,q.lote,'2026-12-17 12:00+00'); EXCEPTION WHEN OTHERS THEN r:=jsonb_build_object('erro',sqlstate,'mensagem',sqlerrm); END;
   RESET ROLE;
   INSERT INTO respostas VALUES(nome,p.apelido,s.situacao,q.pedido,r-'server_time',extract(epoch FROM clock_timestamp()-t)*1000);
  END LOOP; END LOOP; END LOOP;
END $$;
SAVEPOINT partida;
DO $$ DECLARE d text; BEGIN FOR d IN SELECT value FROM private.file_job_contract_journal_v1,jsonb_each_text(before_snapshot) WHERE name='collection_panel_without_lot_v1' LOOP EXECUTE d; END LOOP; END $$;
SELECT pg_temp.rodada('antes') \g /dev/null
SELECT jsonb_agg(to_jsonb(x)) AS antes FROM respostas x \gset
ROLLBACK TO SAVEPOINT partida;
SELECT pg_temp.rodada('agora') \g /dev/null
INSERT INTO respostas SELECT * FROM jsonb_populate_recordset(NULL::respostas,:'antes'::jsonb);
\echo == perfil | situação da célula | lote pedido | resposta igual | ms antes | ms agora
SELECT a.perfil,a.situacao,a.pedido,a.resposta=b.resposta,round(a.ms),round(b.ms) FROM respostas a JOIN respostas b USING(perfil,situacao,pedido) WHERE a.rodada='antes' AND b.rodada='agora' ORDER BY 1,2,3;
\echo == com lote (ativo ou pedido), respostas diferentes: tem de ser 0
SELECT count(*) FROM respostas a JOIN respostas b USING(perfil,situacao,pedido) WHERE a.rodada='antes' AND b.rodada='agora' AND NOT(a.situacao IN('lote excluído','nunca leu')) AND a.resposta IS DISTINCT FROM b.resposta;
\echo == sem lote: antes e agora
SELECT perfil,situacao,pedido,rodada,left((resposta-'steps'-'step_metrics')::text,700) FROM respostas WHERE situacao IN('lote excluído','nunca leu') AND pedido='nenhum' ORDER BY 1,2,4;
\echo == sem lote ativo, com lote pedido: o que mudou
SELECT DISTINCT a.perfil,a.situacao,a.pedido,k,left((a.resposta->k)::text,160),left((b.resposta->k)::text,160) FROM respostas a JOIN respostas b USING(perfil,situacao,pedido),jsonb_object_keys(a.resposta||b.resposta) k WHERE a.rodada='antes' AND b.rodada='agora' AND a.situacao IN('lote excluído','nunca leu') AND a.pedido<>'nenhum' AND a.resposta->k IS DISTINCT FROM b.resposta->k ORDER BY 1,2,3,4;
ROLLBACK;
