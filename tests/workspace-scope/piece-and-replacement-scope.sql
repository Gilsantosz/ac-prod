-- Prova das regras de acesso de peça e reposição (migrações 20261216040000 e 20261216041500).
-- Só em banco LOCAL montado por tests/load/fabrica/montar-local.sh; tudo é desfeito no fim (ROLLBACK):
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 18102 -U supabase_admin -d postgres -X -At -F ' | ' -v ON_ERROR_STOP=1 -f <este arquivo>
-- Peças: para cada perfil e cada peça, o caminho rápido tem de devolver o mesmo que a política da tabela (diferenças = 0).
-- Reposição: a coluna "impressao" resume quem enxerga o quê. Rode com e sem a migração: tem de ser igual para
-- todo perfil ativo. Perfil desativado recebia erro e passa a receber lista vazia (nunca viu nem passa a ver ordens).
\set QUIET on
BEGIN;
SET LOCAL session_replication_role=replica;
SET LOCAL statement_timeout='600s';
-- Dados que separam os casos: outro setor, sem posse, lote planejado sem leitura, célula que só vê parte.
CREATE TEMP TABLE cs AS SELECT id FROM public.sectors WHERE name='CS';
CREATE TEMP TABLE lsm AS SELECT id FROM public.sectors WHERE name='LSM';
CREATE TEMP TABLE sorteio AS SELECT id,row_number() OVER (ORDER BY md5(id::text)) n FROM public.production_lots;
UPDATE private.ws_ownership w SET sector_id=(SELECT id FROM cs) FROM sorteio s WHERE s.n%7=0 AND w.relation_name='production_lots' AND w.resource_id=s.id::text;
UPDATE private.ws_ownership w SET sector_id=(SELECT id FROM cs) FROM public.production_pieces p JOIN sorteio s ON s.id=p.lot_id WHERE s.n%7 IN(0,1) AND w.relation_name='production_pieces' AND w.resource_id=p.id::text;
DELETE FROM private.ws_ownership w USING public.production_pieces p JOIN sorteio s ON s.id=p.lot_id WHERE s.n%7=2 AND w.relation_name='production_pieces' AND w.resource_id=p.id::text;
UPDATE public.production_lots l SET current_cell=NULL FROM sorteio s WHERE s.id=l.id AND s.n%3=0;
DELETE FROM public.production_stage_readings r USING sorteio s WHERE s.id=r.lot_id AND s.n%5<3;
DELETE FROM public.production_collection_events r USING sorteio s WHERE s.id=r.lot_id AND s.n%5<3;
CREATE TEMP TABLE perfis AS
 SELECT p.id,p.role,row_number() OVER (PARTITION BY p.role ORDER BY p.created_at,p.id) n FROM public.profiles p;
CREATE TEMP TABLE casos(caso text,perfil uuid,setor uuid,celulas integer);
INSERT INTO casos SELECT 'administrador',id,(SELECT id FROM lsm),99 FROM perfis WHERE role='admin' AND n=1;
INSERT INTO casos SELECT 'gerente LSM',id,(SELECT id FROM lsm),99 FROM perfis WHERE role='manager' AND n=1;
INSERT INTO casos SELECT 'operador, 1 célula',id,(SELECT id FROM lsm),1 FROM perfis WHERE role='operator' AND n=1;
INSERT INTO casos SELECT 'operador, 2 células',id,(SELECT id FROM lsm),2 FROM perfis WHERE role='operator' AND n=2;
INSERT INTO casos SELECT 'supervisor sem consulta',id,(SELECT id FROM lsm),2 FROM perfis WHERE role='supervisor' AND n=1;
INSERT INTO casos SELECT 'operador do CS',id,(SELECT id FROM cs),99 FROM perfis WHERE role='operator' AND n=3;
INSERT INTO casos SELECT 'sem acesso ao setor',id,(SELECT id FROM lsm),99 FROM perfis WHERE role='operator' AND n=4;
INSERT INTO casos SELECT 'inativo',id,(SELECT id FROM lsm),99 FROM perfis WHERE role='operator' AND n=5;
INSERT INTO casos SELECT 'sem permissão',id,(SELECT id FROM lsm),99 FROM perfis WHERE role='operator' AND n=6;
INSERT INTO casos SELECT 'sem cabeçalho de setor',id,NULL,99 FROM perfis WHERE role='operator' AND n=1;
UPDATE public.profiles SET permissions=coalesce(permissions,'{}')||'{"view_replacements":true,"view_quality":true}' WHERE id IN(SELECT perfil FROM casos);
UPDATE public.profiles SET permissions='{}' WHERE id IN(SELECT perfil FROM casos WHERE caso IN('sem permissão','supervisor sem consulta'));
UPDATE public.profiles SET active=false WHERE id IN(SELECT perfil FROM casos WHERE caso='inativo');
DELETE FROM public.sector_profiles WHERE profile_id IN(SELECT perfil FROM casos WHERE caso IN('operador do CS','sem acesso ao setor'));
INSERT INTO public.sector_profiles(sector_id,profile_id) SELECT setor,perfil FROM casos WHERE caso='operador do CS';
-- Reposições fictícias: com e sem célula de origem, de outro setor e sem posse.
INSERT INTO public.replacement_orders(id,original_piece_id,reason,status,origin_cell_name,created_at)
 SELECT md5('rep'||n)::uuid,p.id,'prova',CASE WHEN n%9=0 THEN 'released' ELSE 'completed' END,
  CASE n%10 WHEN 1 THEN 'Corte' WHEN 2 THEN 'bordo ' WHEN 3 THEN '' WHEN 4 THEN 'Célula inexistente' END,now()-n*interval '1 minute'
 FROM (SELECT id,row_number() OVER (ORDER BY md5(id::text)) k FROM public.production_pieces LIMIT 2000) p, generate_series(1,11) g, LATERAL (SELECT (g-1)*2000+k n) x;
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source)
 SELECT 'replacement_orders',md5('rep'||n)::uuid::text,CASE WHEN n%8=0 THEN (SELECT id FROM cs) ELSE (SELECT id FROM lsm) END,'linked' FROM generate_series(1,22000) n WHERE n%11<>0
 ON CONFLICT DO NOTHING;
CREATE TEMP TABLE guardadas AS SELECT * FROM public.sector_cells;
CREATE TEMP TABLE celulas AS SELECT c.id,row_number() OVER (ORDER BY (SELECT count(DISTINCT lot_id) FROM public.production_stage_readings r WHERE r.cell_name=c.name) DESC,c.name) n
 FROM public.cells c JOIN public.sector_cells sc ON sc.cell_id=c.id WHERE sc.sector_id=(SELECT id FROM lsm);
CREATE TEMP TABLE pecas AS SELECT (row_number() OVER (ORDER BY md5(id::text))-1)/50 lote,id FROM public.production_pieces;
ANALYZE public.replacement_orders; ANALYZE private.ws_ownership; ANALYZE pecas;
CREATE TEMP TABLE resultado(prova text,caso text,visiveis bigint,total bigint,diferencas bigint,impressao text,ms numeric);
GRANT SELECT ON casos,pecas TO authenticated; GRANT INSERT,SELECT ON resultado TO authenticated;

CREATE FUNCTION pg_temp.provar() RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; b integer; ids uuid[]; direto jsonb; rapido jsonb; vis bigint; dif bigint; t timestamptz; m1 numeric; det bigint; p uuid; erro text; marca text; n bigint;
BEGIN
 FOR c IN SELECT * FROM casos ORDER BY caso LOOP
  SET LOCAL ROLE supabase_admin;
  DELETE FROM public.sector_cells; INSERT INTO public.sector_cells SELECT * FROM guardadas;
  DELETE FROM public.sector_cells WHERE cell_id IN(SELECT id FROM celulas WHERE celulas.n>c.celulas);
  PERFORM set_config('request.jwt.claims',json_build_object('sub',c.perfil,'role','authenticated','aud','authenticated')::text,true),
   set_config('request.headers',CASE WHEN c.setor IS NULL THEN '{}' ELSE json_build_object('x-client-info','acprod-workspace/1/'||c.setor)::text END,true);
  SET LOCAL ROLE authenticated;
  -- Peças: política da tabela contra caminho rápido, 50 por vez como a tela pede.
  vis:=0; dif:=0; det:=0; m1:=0; erro:=NULL;
  FOR b IN 0..(SELECT max(lote) FROM pecas) LOOP
   ids:=ARRAY(SELECT id FROM pecas WHERE lote=b);
   BEGIN
    direto:=(SELECT coalesce(jsonb_object_agg(x.id,x.status),'{}') FROM public.production_pieces x WHERE x.id=ANY(ids));
   EXCEPTION WHEN insufficient_privilege THEN direto:='"negado"'; END;
   t:=clock_timestamp();
   BEGIN
    rapido:=(SELECT coalesce(jsonb_object_agg(x.id,x.status),'{}') FROM public.get_collection_piece_statuses_v1(ids) x);
   EXCEPTION WHEN insufficient_privilege THEN rapido:='"negado"'; END;
   m1:=m1+extract(epoch FROM clock_timestamp()-t)*1000;
   IF direto IS DISTINCT FROM rapido THEN dif:=dif+1; END IF;
   IF jsonb_typeof(direto)='object' THEN vis:=vis+(SELECT count(*) FROM jsonb_object_keys(direto)); ELSE erro:='negado'; END IF;
   IF b%9=0 THEN -- detalhe completo da primeira peça da página
    p:=ids[1];
    BEGIN direto:=(SELECT to_jsonb(x) FROM public.production_pieces x WHERE x.id=p); EXCEPTION WHEN insufficient_privilege THEN direto:='"negado"'; END;
    BEGIN rapido:=public.get_collection_piece_details_v1(p); EXCEPTION WHEN insufficient_privilege THEN rapido:='"negado"'; END;
    IF direto IS DISTINCT FROM rapido THEN det:=det+1; END IF;
   END IF;
  END LOOP;
  INSERT INTO resultado VALUES('peças',c.caso,vis,(SELECT count(*) FROM pecas),dif+det,coalesce(erro,'ok'),round(m1/(b+1),1));
  -- Reposição: conjunto visível por perfil.
  t:=clock_timestamp();
  BEGIN SELECT count(*),coalesce(md5(string_agg(id::text,',' ORDER BY id)),'vazio') INTO n,marca FROM public.replacement_orders;
  EXCEPTION WHEN insufficient_privilege THEN n:=0; marca:='negado'; END;
  INSERT INTO resultado VALUES('reposição',c.caso,n,22000,NULL,marca,round(extract(epoch FROM clock_timestamp()-t)*1000,1));
 END LOOP;
 SET LOCAL ROLE supabase_admin;
END $$;
GRANT SELECT ON guardadas,celulas TO authenticated;
SELECT pg_temp.provar();
\o
SELECT prova,caso,visiveis,total,coalesce(diferencas::text,'-'),impressao,ms FROM resultado ORDER BY 1,2;
SELECT 'contratos',private.collection_piece_status_contract_valid_v1(),private.collection_piece_details_contract_valid_v1();
ROLLBACK;
