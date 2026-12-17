-- Prova dos avisos ao vivo do Posto de Reposição (migração 20261217150000): quem recebe e quem não recebe o canal da célula.
-- Só em banco LOCAL montado por tests/load/fabrica/montar-local.sh, com a migração aplicada; tudo é desfeito no fim:
--   PGPASSWORD=postgres psql -h 127.0.0.1 -p 18102 -U supabase_admin -d postgres -X -At -F ' | ' -v ON_ERROR_STOP=1 -f <este arquivo>
-- Repete o que o serviço Realtime faz na inscrição: lê realtime.messages com o papel e a identidade da conta.
\set QUIET on
BEGIN;
SET LOCAL statement_timeout='60s';
CREATE TEMP TABLE base AS SELECT p.id conta,o.id colaborador,c.id celula,c.name celula_nome,so.sector_id setor,
 (SELECT x.id FROM public.cells x WHERE x.active AND x.id<>c.id ORDER BY x.name LIMIT 1) outra
 FROM public.operators o JOIN public.sector_operators so ON so.operator_id=o.id JOIN public.operator_cell_assignments a ON a.operator_id=o.id AND a.active
 JOIN public.cells c ON c.id=a.cell_id AND c.active JOIN public.sector_cells sc ON sc.cell_id=c.id AND sc.sector_id=so.sector_id
 JOIN public.sector_profiles sp ON sp.sector_id=so.sector_id JOIN public.profiles p ON p.id=sp.profile_id AND p.active AND p.role NOT IN ('admin','manager','supervisor') JOIN auth.users u ON u.id=p.id
 WHERE o.active AND o.profile_id IS NULL ORDER BY o.login_name,p.created_at LIMIT 1;
DO $$ BEGIN IF (SELECT count(*) FROM base)<>1 THEN RAISE EXCEPTION 'cadastre a fábrica do ensaio antes da prova'; END IF; END $$;
CREATE TEMP TABLE casos(n int,caso text,esperado boolean,preparo text,topico text);
INSERT INTO casos VALUES
 (1,'sessão do posto aberta na célula',true,NULL,'celula'),
 (2,'conta da Qualidade com sessão aberta',true,$q$UPDATE public.profiles SET role='quality_manager' WHERE id=(SELECT conta FROM base)$q$,'celula'),
 (3,'canal de outra célula',false,NULL,'outra'),
 (4,'sem sessão',false,$q$DELETE FROM public.operator_sessions WHERE auth_user_id=(SELECT conta FROM base)$q$,'celula'),
 (5,'sessão encerrada',false,$q$UPDATE public.operator_sessions SET ended_at=now() WHERE auth_user_id=(SELECT conta FROM base)$q$,'celula'),
 (6,'sessão revogada',false,$q$UPDATE public.operator_sessions SET revoked_at=now() WHERE auth_user_id=(SELECT conta FROM base)$q$,'celula'),
 (7,'sessão vencida',false,$q$UPDATE public.operator_sessions SET started_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE auth_user_id=(SELECT conta FROM base)$q$,'celula'),
 (8,'sessão de outra conta',false,$q$UPDATE public.operator_sessions SET auth_user_id=(SELECT id FROM public.profiles WHERE role='admin' AND active LIMIT 1) WHERE auth_user_id=(SELECT conta FROM base)$q$,'celula'),
 (9,'colaborador sem liberação para reposição',false,$q$UPDATE public.operators SET replacement_enabled=false WHERE id=(SELECT colaborador FROM base)$q$,'celula'),
 (10,'colaborador inativo',false,$q$UPDATE public.operators SET active=false WHERE id=(SELECT colaborador FROM base)$q$,'celula'),
 (11,'vínculo com a célula encerrado',false,$q$UPDATE public.operator_cell_assignments SET active=false WHERE operator_id=(SELECT colaborador FROM base)$q$,'celula'),
 (12,'conta desativada',false,$q$UPDATE public.profiles SET active=false WHERE id=(SELECT conta FROM base)$q$,'celula'),
 (13,'conta sem acesso ao setor',false,$q$DELETE FROM public.sector_profiles WHERE profile_id=(SELECT conta FROM base)$q$,'celula'),
 (14,'supervisor sem sessão, como antes',true,$q$WITH x AS (DELETE FROM public.operator_sessions WHERE auth_user_id=(SELECT conta FROM base)) UPDATE public.profiles SET role='supervisor' WHERE id=(SELECT conta FROM base)$q$,'celula'),
 (15,'colaborador com conta própria, como antes',NULL,$q$WITH x AS (DELETE FROM public.operator_sessions WHERE auth_user_id=(SELECT conta FROM base)) UPDATE public.operators SET profile_id=(SELECT conta FROM base) WHERE id=(SELECT colaborador FROM base)$q$,'celula');
CREATE TEMP TABLE resultado(n int,regra text,recebe boolean);
GRANT ALL ON base,casos,resultado TO authenticated;
CREATE FUNCTION pg_temp.rodar(regra text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c record; b base; alvo text; v boolean;
BEGIN
 SELECT * INTO b FROM base;
 FOR c IN SELECT * FROM casos ORDER BY n LOOP
  BEGIN
   SET LOCAL session_replication_role=replica;
   UPDATE public.operators SET replacement_enabled=true WHERE id=b.colaborador;
   DELETE FROM public.operator_sessions WHERE auth_user_id=b.conta;
   INSERT INTO public.operator_sessions(operator_id,token_hash,cell_id,cell_name_snapshot,station_name_snapshot,device_id,auth_user_id,started_at,expires_at)
    VALUES(b.colaborador,md5(random()::text),b.celula,b.celula_nome,'Posto de Reposição','prova',b.conta,now(),now()+interval '8 hours');
   IF c.preparo IS NOT NULL THEN EXECUTE c.preparo; END IF;
   alvo:='replacement:cell:'||CASE c.topico WHEN 'celula' THEN b.celula ELSE b.outra END;
   INSERT INTO realtime.messages(topic,extension,event,private,payload) VALUES(alvo,'broadcast','prova',true,'{}');
   SET LOCAL session_replication_role=origin;
   PERFORM set_config('request.jwt.claims',jsonb_build_object('sub',b.conta,'role','authenticated','aud','authenticated')::text,true),set_config('request.headers','',true),set_config('realtime.topic',alvo,true);
   SET LOCAL ROLE authenticated;
   SELECT EXISTS(SELECT 1 FROM realtime.messages m WHERE m.topic=alvo AND m.event='prova') INTO v;
   RESET ROLE;
   RAISE EXCEPTION USING ERRCODE='P0099',MESSAGE=v::text;
  EXCEPTION WHEN SQLSTATE 'P0099' THEN v:=sqlerrm::boolean; END;
  INSERT INTO resultado VALUES(c.n,regra,v);
 END LOOP;
END $$;
SAVEPOINT nova;
SELECT pg_temp.rodar('nova') \g /dev/null
DO $$ BEGIN EXECUTE format('ALTER POLICY replacement_cell_broadcast_read ON realtime.messages USING (%s)',(SELECT before_snapshot->>'replacement_cell_broadcast_read' FROM private.file_job_contract_journal_v1 WHERE name='replacement_station_live_notices_v1')); END $$;
SELECT pg_temp.rodar('anterior') \g /dev/null
SELECT c.n,c.caso,'antes '||a.recebe,'agora '||r.recebe,CASE WHEN r.recebe IS DISTINCT FROM coalesce(c.esperado,a.recebe) OR (a.recebe AND NOT r.recebe) THEN 'ERRADO' ELSE 'ok' END
 FROM casos c JOIN resultado r ON r.n=c.n AND r.regra='nova' JOIN resultado a ON a.n=c.n AND a.regra='anterior' ORDER BY c.n;
DO $$ BEGIN IF EXISTS(SELECT 1 FROM casos c JOIN resultado r ON r.n=c.n AND r.regra='nova' JOIN resultado a ON a.n=c.n AND a.regra='anterior' WHERE r.recebe IS DISTINCT FROM coalesce(c.esperado,a.recebe) OR (a.recebe AND NOT r.recebe)) THEN RAISE EXCEPTION 'a regra dos avisos não confere'; END IF; END $$;
ROLLBACK;
