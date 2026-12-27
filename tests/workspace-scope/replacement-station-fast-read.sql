-- Prova da leitura rápida no Posto de Reposição (migração 20261217140000).
-- Só em banco LOCAL montado por tests/load/fabrica/montar-local.sh, com a migração aplicada e peças importadas; tudo é desfeito no fim:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 18102 -U supabase_admin -d postgres -X -At -F ' | ' -v ON_ERROR_STOP=1 -f <este arquivo>
-- Faz as mesmas leituras duas vezes, com as funções de antes (guardadas no diário da migração) e com as de agora, e compara
-- as respostas e tudo o que ficou gravado: peças, ordens, lotes, leituras, eventos, auditoria, não conformidades e lote geral.
\set QUIET on
BEGIN;
SET LOCAL statement_timeout='900s';
SELECT set_config('prova.adm',(SELECT p.id::text FROM public.profiles p JOIN auth.users u ON u.id=p.id WHERE p.role='admin' AND p.active ORDER BY p.created_at LIMIT 1),true) IS NULL,
 set_config('prova.lsm',(SELECT id::text FROM public.sectors WHERE name='LSM'),true) IS NULL,
 set_config('prova.cs',(SELECT id::text FROM public.sectors WHERE name='CS'),true) IS NULL \g /dev/null
CREATE FUNCTION pg_temp.entrar(perfil text,setor text) RETURNS void LANGUAGE sql AS $$
 SELECT set_config('request.jwt.claims',CASE WHEN perfil IS NULL THEN '' ELSE jsonb_build_object('sub',perfil,'role','authenticated','aud','authenticated')::text END,true),
  set_config('request.headers',CASE WHEN setor IS NULL THEN '{}' ELSE jsonb_build_object('x-client-info','acprod-workspace/1/'||setor)::text END,true) $$;
SELECT pg_temp.entrar(current_setting('prova.adm'),current_setting('prova.lsm')) \g /dev/null

-- 24 ordens liberadas pela função de verdade, em lotes diferentes, e casos que não podem passar.
CREATE TEMP TABLE casos(n integer PRIMARY KEY,ordem uuid,original uuid,reposicao uuid,tipo text);
INSERT INTO casos(n,ordem,original,tipo)
 SELECT row_number() OVER (ORDER BY md5(x.id::text)),gen_random_uuid(),x.id,'normal'
 FROM (SELECT p.id,row_number() OVER (PARTITION BY p.lot_id ORDER BY md5(p.id::text)) k FROM public.production_pieces p
  WHERE p.status='planned' AND p.lot_id IS NOT NULL AND NOT coalesce(p.is_replacement,false) AND p.replacement_status='none') x WHERE x.k=1 ORDER BY md5(x.id::text) LIMIT 24;
INSERT INTO public.replacement_orders(id,original_piece_id,reason,status,lot_id,production_order_id,replacement_code,created_by)
 SELECT c.ordem,p.id,'prova','requested',p.lot_id,p.production_order_id,'PROVA-'||c.n,current_setting('prova.adm')::uuid FROM casos c JOIN public.production_pieces p ON p.id=c.original;
SELECT count(public.approve_piece_replacement(ordem,'{}')) FROM casos \g /dev/null
UPDATE casos c SET reposicao=r.replacement_piece_id FROM public.replacement_orders r WHERE r.id=c.ordem;
SET LOCAL session_replication_role=replica;
-- Rota sem a etapa "canal", que não tem célula, para a reposição poder terminar.
UPDATE public.production_pieces p SET route_steps=array_remove(array_remove(p.route_steps,'canal'),'cnc') FROM casos c WHERE p.id IN(c.original,c.reposicao);
-- Três lotes em que só falta a reposição: a última etapa fecha o lote.
UPDATE public.production_pieces p SET status='completed',completed_steps=p.route_steps FROM public.production_pieces o JOIN casos c ON c.original=o.id
 WHERE c.n<=3 AND p.lot_id=o.lot_id AND p.id NOT IN(c.original,c.reposicao);
UPDATE public.production_lots l SET planned_quantity=(SELECT count(*) FROM public.production_pieces q WHERE q.lot_id=l.id AND NOT coalesce(q.is_replacement,false)) FROM casos c JOIN public.production_pieces o ON o.id=c.original WHERE c.n<=3 AND l.id=o.lot_id;
-- Um lote com peça pronta de rota incompleta e outro com reposição antiga concluída.
UPDATE public.production_pieces p SET status='completed',completed_steps=p.route_steps[1:1] WHERE p.id IN(SELECT q.id FROM public.production_pieces q JOIN casos c ON c.n=4 JOIN public.production_pieces o ON o.id=c.original WHERE q.lot_id=o.lot_id AND q.id NOT IN(c.original,c.reposicao) ORDER BY q.id LIMIT 5);
INSERT INTO public.quality_nonconformities(id,nc_code,piece_id,lot_id,related_replacement_id,status,quantity) SELECT md5('nc'||c.n)::uuid,'PROVA-'||c.n,c.original,o.lot_id,c.ordem,'open',1 FROM casos c JOIN public.production_pieces o ON o.id=c.original WHERE c.n IN(1,5);
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) SELECT 'quality_nonconformities',md5('nc'||n)::uuid::text,current_setting('prova.lsm')::uuid,'linked' FROM casos WHERE n IN(1,5);
UPDATE public.replacement_orders r SET status='cancelled' FROM casos c WHERE c.n=10 AND r.id=c.ordem;
UPDATE public.replacement_orders r SET status='requested' FROM casos c WHERE c.n=11 AND r.id=c.ordem;
UPDATE public.production_pieces p SET is_blocked=true,block_reason='prova' FROM casos c WHERE c.n=12 AND p.id=c.reposicao;
UPDATE public.production_pieces p SET lot_id=NULL FROM casos c WHERE c.n=13 AND p.id=c.reposicao;
UPDATE private.ws_ownership w SET sector_id=current_setting('prova.cs')::uuid FROM casos c WHERE c.n=14 AND w.relation_name='replacement_orders' AND w.resource_id=c.ordem::text;
UPDATE private.ws_ownership w SET sector_id=current_setting('prova.cs')::uuid FROM casos c WHERE c.n=15 AND w.relation_name='production_pieces' AND w.resource_id=c.reposicao::text;
UPDATE private.ws_ownership w SET sector_id=current_setting('prova.cs')::uuid FROM casos c WHERE c.n=16 AND w.relation_name='production_pieces' AND w.resource_id=c.original::text;
DELETE FROM private.ws_ownership w USING casos c WHERE c.n=17 AND w.relation_name='production_pieces' AND w.resource_id=c.reposicao::text;
-- A mesma peça com uma reposição já concluída e mais nova: vale a que está aberta.
INSERT INTO public.production_pieces SELECT (jsonb_populate_record(NULL::public.production_pieces,to_jsonb(p)||jsonb_build_object('id',md5('velha'||c.n)::uuid,'piece_uid',p.piece_uid||'.V','traceability_code',p.traceability_code||'.V','status','completed','completed_steps',p.route_steps))).* FROM casos c JOIN public.production_pieces p ON p.id=c.reposicao WHERE c.n IN(6,7);
INSERT INTO public.replacement_orders SELECT (jsonb_populate_record(NULL::public.replacement_orders,to_jsonb(r)||jsonb_build_object('id',md5('ordem-velha'||c.n)::uuid,'replacement_piece_id',md5('velha'||c.n)::uuid,'status','completed','created_at',now()+interval '1 day'))).* FROM casos c JOIN public.replacement_orders r ON r.id=c.ordem WHERE c.n IN(6,7);
UPDATE public.replacement_orders r SET status='completed' FROM casos c WHERE c.n=7 AND r.id=c.ordem;
INSERT INTO private.ws_ownership(relation_name,resource_id,sector_id,source) SELECT x.rel,x.id::text,current_setting('prova.lsm')::uuid,'linked' FROM casos c,LATERAL (VALUES('production_pieces',md5('velha'||c.n)::uuid),('replacement_orders',md5('ordem-velha'||c.n)::uuid)) x(rel,id) WHERE c.n IN(6,7);
SET LOCAL session_replication_role=origin;

-- Um colaborador com acesso a todas as células, um posto por etapa, para o administrador e para um operador comum.
CREATE TEMP TABLE perfis(apelido text,perfil text,setor text);
INSERT INTO perfis VALUES('administrador',current_setting('prova.adm'),current_setting('prova.lsm')),('administrador no outro setor',current_setting('prova.adm'),current_setting('prova.cs')),('administrador sem setor',current_setting('prova.adm'),NULL);
INSERT INTO perfis SELECT 'operador',p.id::text,current_setting('prova.lsm') FROM public.profiles p JOIN auth.users u ON u.id=p.id JOIN public.sector_profiles s ON s.profile_id=p.id AND s.sector_id=current_setting('prova.lsm')::uuid WHERE p.role='operator' AND p.active ORDER BY p.created_at,p.id LIMIT 1;
CREATE TEMP TABLE posto AS SELECT (SELECT o.id FROM public.operators o JOIN public.sector_operators s ON s.operator_id=o.id AND s.sector_id=current_setting('prova.lsm')::uuid WHERE o.active ORDER BY o.id LIMIT 1) colaborador;
UPDATE public.operators SET replacement_enabled=true,login_enabled=true WHERE id=(SELECT colaborador FROM posto);
DELETE FROM public.operator_machine_assignments WHERE operator_id=(SELECT colaborador FROM posto);
DELETE FROM public.workstation_operator_authorizations;
DELETE FROM public.operator_cell_assignments WHERE operator_id=(SELECT colaborador FROM posto);
INSERT INTO public.operator_cell_assignments(operator_id,cell_id,active,valid_from) SELECT colaborador,c.id,true,now()-interval '1 day' FROM posto,public.cells c WHERE c.active;
INSERT INTO public.operator_sessions(operator_id,token_hash,cell_id,station_name_snapshot,shift_snapshot,device_id,expires_at,auth_user_id)
 SELECT colaborador,encode(extensions.digest('prova-'||p.perfil||'-'||public.normalize_replacement_step_code(c.name),'sha256'),'hex'),c.id,'Posto de Reposição','1','prova-'||p.perfil,now()+interval '1 day',p.perfil::uuid
 FROM posto,(SELECT DISTINCT perfil FROM perfis) p,public.cells c WHERE c.active AND public.normalize_replacement_step_code(c.name) IN('cut','edge','drill','joinery','separation','packaging');
ANALYZE public.production_pieces; ANALYZE public.replacement_orders; ANALYZE private.ws_ownership;
GRANT SELECT ON casos,perfis TO authenticated;

CREATE TEMP TABLE respostas(seq serial,caso integer,perfil text,etapa text,forma text,resposta jsonb,ms numeric);
GRANT ALL ON respostas TO authenticated; GRANT USAGE ON SEQUENCE respostas_seq_seq TO authenticated;
CREATE FUNCTION pg_temp.ler(p record,p_caso integer,p_etapa text,p_forma text,p_codigo text,p_evento text DEFAULT NULL) RETURNS void LANGUAGE plpgsql AS $$
DECLARE r jsonb; t timestamptz;
BEGIN
 PERFORM pg_temp.entrar(p.perfil,p.setor);
 SET LOCAL ROLE authenticated; t:=clock_timestamp();
 BEGIN r:=public.collect_replacement_stage_v3('prova-'||p.perfil||'-'||p_etapa,p_codigo,md5(coalesce(p_evento,concat_ws('|',p.apelido,p_caso,p_etapa,p_forma)))::uuid,'prova-'||p.perfil,now(),'{}');
  -- O fechamento da gravação, como na chamada da tela: roda o que ficou adiado e encerra as marcas da transação.
  SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED;
 EXCEPTION WHEN OTHERS THEN r:=jsonb_build_object('erro',sqlstate,'mensagem',sqlerrm); END;
 PERFORM set_config('acprod.replacement_station_read','',true);
 INSERT INTO respostas(caso,perfil,etapa,forma,resposta,ms) VALUES(p_caso,p.apelido,p_etapa,p_forma,r-'reading_id',extract(epoch FROM clock_timestamp()-t)*1000);
 RESET ROLE;
END $$;
CREATE FUNCTION pg_temp.rodada() RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE p record; c record; e text; f record; saida jsonb; ult text;
BEGIN
 TRUNCATE respostas;
 -- 1. Quem não pode e códigos que não existem: nada pode ser gravado.
 FOR p IN SELECT * FROM perfis ORDER BY apelido LOOP
  FOR f IN SELECT * FROM (VALUES('inexistente','000000'),('vazio',' '),('uuid inexistente','00000000-0000-4000-8000-00000000ffff'),('curinga','%')) v(forma,codigo) LOOP PERFORM pg_temp.ler(p,0,'cut',f.forma,f.codigo); END LOOP;
  IF p.apelido NOT IN('administrador','operador') THEN
   FOR c IN SELECT k.n,r.replacement_barcode FROM casos k JOIN public.replacement_orders r ON r.id=k.ordem ORDER BY k.n LIMIT 17 LOOP PERFORM pg_temp.ler(p,c.n,'packaging','etiqueta',c.replacement_barcode); END LOOP;
  END IF;
 END LOOP;
 -- 2. Cada forma de código que a busca aceita, em ordens diferentes, e o código da peça original.
 FOR c IN SELECT k.*,r.replacement_barcode bc,r.replacement_code rc,s.piece_uid,s.traceability_code,s.piece_code,o.piece_uid o_uid,o.traceability_code o_tc,o.piece_code o_pc,CASE WHEN k.n%2=0 THEN 'operador' ELSE 'administrador' END quem,s.route_steps
   FROM casos k JOIN public.replacement_orders r ON r.id=k.ordem JOIN public.production_pieces s ON s.id=k.reposicao JOIN public.production_pieces o ON o.id=k.original ORDER BY k.n LOOP
  SELECT * INTO p FROM perfis WHERE apelido=c.quem;
  FOR f IN SELECT * FROM (VALUES('original id',c.original::text),('original peça',c.o_pc),('original uid',c.o_uid),('ordem id',c.ordem::text),('uuid maiúsculo',upper(c.reposicao::text)),('minúsculo',lower(c.piece_uid)),('espaços','  '||c.bc||' ')) v(forma,codigo) LOOP
   PERFORM pg_temp.ler(p,c.n,'packaging',f.forma,f.codigo); END LOOP;
  -- 3. A rota inteira, trocando a forma do código a cada etapa, com etapa adiantada, repetida e reenviada.
  FOREACH e IN ARRAY c.route_steps LOOP
   ult:=CASE (c.n+array_position(c.route_steps,e))%6 WHEN 0 THEN c.bc WHEN 1 THEN c.rc WHEN 2 THEN c.piece_uid WHEN 3 THEN c.traceability_code WHEN 4 THEN c.piece_code ELSE c.reposicao::text END;
   CONTINUE WHEN c.n>18 AND e<>c.route_steps[1];
   PERFORM pg_temp.ler(p,c.n,'joinery','fora da rota '||e,ult);
   PERFORM pg_temp.ler(p,c.n,e,'leitura',ult);
   PERFORM pg_temp.ler(p,c.n,e,'reenvio',ult,concat_ws('|',p.apelido,c.n,e,'leitura'));
   PERFORM pg_temp.ler(p,c.n,e,'repetida',ult);
  END LOOP;
 END LOOP;
 -- 4. A tarefa que recalcula os lotes gerais, e o retrato de tudo.
 PERFORM pg_temp.entrar(NULL,NULL); FOR i IN 1..12 LOOP PERFORM private.drain_collection_batch_refresh_pending_v1(20); END LOOP;
 PERFORM pg_temp.entrar(NULL,NULL);
 SELECT jsonb_build_object(
  'respostas',(SELECT jsonb_object_agg(concat_ws(' / ',caso,perfil,etapa,forma),resposta-'lot' ORDER BY seq) FROM respostas),
  'lote na resposta',(SELECT jsonb_object_agg(concat_ws(' / ',caso,perfil,etapa,forma),resposta->'lot' ORDER BY seq) FROM respostas WHERE resposta?'lot'),
  'peças',(SELECT jsonb_object_agg(q.id,(to_jsonb(q)-'updated_at') ORDER BY q.id) FROM public.production_pieces q WHERE q.id IN(SELECT original FROM casos UNION SELECT reposicao FROM casos UNION SELECT md5('velha'||n)::uuid FROM casos)),
  'ordens',(SELECT jsonb_object_agg(q.id,(to_jsonb(q)-'updated_at'-'completed_at')||jsonb_build_object('terminou',q.completed_at IS NOT NULL) ORDER BY q.id) FROM public.replacement_orders q WHERE q.replacement_code LIKE 'PROVA-%'),
  'lotes',(SELECT jsonb_object_agg(q.id,to_jsonb(q)-'updated_at'-'closed_at'-'actual_end'-'retention_until' ORDER BY q.id) FROM public.production_lots q WHERE q.id IN(SELECT lot_id FROM public.production_pieces WHERE id IN(SELECT original FROM casos))),
  'lotes gerais',(SELECT jsonb_object_agg(q.id,to_jsonb(q)-'updated_at'-'collection_snapshot_updated_at'-'completed_at' ORDER BY q.id) FROM public.promob_import_batches q),
  'leituras',(SELECT jsonb_object_agg(q.client_event_id,to_jsonb(q)-'id'-'created_at'-'updated_at'-'hour'-'ingested_at'-'event_at' ORDER BY q.client_event_id) FROM public.production_stage_readings q WHERE q.created_at>=transaction_timestamp()),
  'eventos',(SELECT jsonb_object_agg(q.client_event_id,(to_jsonb(q)-'id'-'created_at'-'updated_at'-'hour'-'reading_id'-'processed_at'-'created_at_client'-'occurred_at'-'result_payload')||jsonb_build_object('r',q.result_payload-'reading_id') ORDER BY q.client_event_id) FROM public.production_collection_events q WHERE q.created_at>=transaction_timestamp()),
  'auditoria',(SELECT jsonb_agg(jsonb_build_array(q.action,q.entity_id,q.metadata) ORDER BY q.action,q.entity_id,q.metadata::text) FROM public.system_audit_logs q WHERE q.page='Posto de Reposicao' AND q.created_at>=transaction_timestamp()),
  'não conformidades',(SELECT jsonb_agg(jsonb_build_array(q.related_replacement_id,q.piece_id,q.status,q.closed_at IS NOT NULL) ORDER BY q.related_replacement_id,q.piece_id) FROM public.quality_nonconformities q WHERE q.related_replacement_id IN(SELECT ordem FROM casos)),
  'avisos ao posto',(SELECT jsonb_agg(jsonb_build_array(q.topic,q.event,q.payload-'id') ORDER BY q.topic,q.event,(q.payload-'id')::text) FROM realtime.messages q WHERE q.inserted_at>=transaction_timestamp() AND q.topic LIKE 'replacement:cell:%'),
  'pendências',(SELECT count(*) FROM private.collection_batch_refresh_requests_v1)+(SELECT count(*) FROM private.collection_batch_refresh_pending_v1),
  'tempo',(SELECT jsonb_build_object('gravadas',count(*) FILTER(WHERE forma='leitura' AND (resposta->>'success')::boolean),'ms gravada',round(avg(ms) FILTER(WHERE forma='leitura' AND (resposta->>'success')::boolean)),'ms inexistente',round(avg(ms) FILTER(WHERE forma='inexistente'))) FROM respostas)
 ) INTO saida;
 -- A função antiga somava o lote geral no meio da gravação, antes de a ordem mudar; por isso a conta é refeita no fim.
 PERFORM set_config('request.jwt.claims','{"role":"service_role"}',true);
 PERFORM public.refresh_pcp_batch_progress(b) FROM (SELECT DISTINCT q.pcp_import_batch_id b FROM public.production_pieces q WHERE q.id IN(SELECT original FROM casos)) x;
 PERFORM pg_temp.entrar(NULL,NULL);
 RETURN saida||jsonb_build_object('lotes gerais refeitos',(SELECT jsonb_object_agg(q.id,to_jsonb(q)-'updated_at'-'collection_snapshot_updated_at'-'completed_at' ORDER BY q.id) FROM public.promob_import_batches q));
END $$;

SAVEPOINT partida;
DO $$ DECLARE d text; BEGIN FOR d IN SELECT value FROM private.file_job_contract_journal_v1,jsonb_each_text(before_snapshot) WHERE name='replacement_station_fast_read_v1' LOOP EXECUTE d; END LOOP; END $$;
SELECT pg_temp.rodada() AS antes \gset
ROLLBACK TO SAVEPOINT partida;
SELECT pg_temp.rodada() AS agora \gset
CREATE TEMP TABLE dois AS SELECT :'antes'::jsonb antes,:'agora'::jsonb agora;
\echo == parte | registros | diferenças
SELECT k,CASE jsonb_typeof(antes->k) WHEN 'object' THEN (SELECT count(*) FROM jsonb_object_keys(antes->k)) WHEN 'array' THEN jsonb_array_length(antes->k) END,
 CASE WHEN antes->k IS NOT DISTINCT FROM agora->k THEN 0 WHEN jsonb_typeof(antes->k)='object' THEN (SELECT count(*) FROM jsonb_each(antes->k) a FULL JOIN jsonb_each(agora->k) b USING(key) WHERE a.value IS DISTINCT FROM b.value) ELSE -1 END
 FROM dois,unnest(ARRAY['respostas','lote na resposta','peças','ordens','lotes','lotes gerais','lotes gerais refeitos','leituras','eventos','auditoria','não conformidades','avisos ao posto','pendências']) k;
\echo == lote geral ao fim das leituras, comparado com a conta refeita: antes | agora
SELECT (SELECT count(*) FROM jsonb_each(antes->'lotes gerais') x WHERE x.value IS DISTINCT FROM antes->'lotes gerais refeitos'->x.key),(SELECT count(*) FROM jsonb_each(agora->'lotes gerais') x WHERE x.value IS DISTINCT FROM agora->'lotes gerais refeitos'->x.key) FROM dois;
\echo == respostas distintas cobertas
SELECT coalesce(v->>'reason_code',v->>'erro'),count(*) FROM dois,jsonb_each(antes->'respostas') x(k,v) GROUP BY 1 ORDER BY 2 DESC;
\echo == tempo antes e agora
SELECT antes->'tempo',agora->'tempo' FROM dois;
\echo == campos diferentes, se houver
SELECT k,campo.key,count(*),left(min(campo.a),300),left(min(campo.b),300) FROM dois,unnest(ARRAY['respostas','lote na resposta','peças','ordens','lotes','lotes gerais','leituras','eventos']) k,
 LATERAL (SELECT coalesce(a.key,b.key) linha,a.value av,b.value bv FROM jsonb_each(antes->k) a FULL JOIN jsonb_each(agora->k) b USING(key) WHERE a.value IS DISTINCT FROM b.value) z,
 LATERAL (SELECT key,x.value::text a,y.value::text b FROM jsonb_each(coalesce(nullif(z.av,'null'),'{}')) x FULL JOIN jsonb_each(coalesce(nullif(z.bv,'null'),'{}')) y USING(key) WHERE x.value IS DISTINCT FROM y.value) campo GROUP BY 1,2;
SELECT 'aviso',x.n,left(x.v::text,400),left((agora->'avisos ao posto'->(x.n-1)::integer)::text,400) FROM dois,jsonb_array_elements(antes->'avisos ao posto') WITH ORDINALITY x(v,n) WHERE x.v IS DISTINCT FROM agora->'avisos ao posto'->(x.n-1)::integer LIMIT 2;
ROLLBACK;
