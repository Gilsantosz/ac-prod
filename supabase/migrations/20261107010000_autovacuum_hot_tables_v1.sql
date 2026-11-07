-- Manutenção automática das tabelas quentes da coleta e do isolamento por setor.
-- Com o padrão (20% de linhas mudadas), private.ws_ownership (~1 milhão de linhas)
-- nunca tinha recebido autovacuum e só 68% das páginas estavam marcadas como
-- visíveis; production_pieces estava em 29%. Isso força leituras extras no heap nas
-- views protegidas (ex.: 382 heap fetches numa consulta de 1 lote). Após VACUUM
-- manual a consulta de lote pela view caiu de 1,44 ms para 0,99 ms.
-- Aqui os limites passam a ser proporcionais ao volume da coleta (~250 mil
-- leituras por turno): vacuum a cada ~1-2% de mudanças, analyze a cada ~0,5-1%.
SET LOCAL lock_timeout='3s';
ALTER TABLE private.ws_ownership SET (autovacuum_vacuum_scale_factor=0.01, autovacuum_analyze_scale_factor=0.005, autovacuum_vacuum_insert_scale_factor=0.01);
ALTER TABLE public.production_pieces SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
ALTER TABLE public.production_events SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
ALTER TABLE public.coletas_producao SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
ALTER TABLE public.production_collection_events SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
ALTER TABLE public.production_stage_readings SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
ALTER TABLE public.collection_processing_attempts SET (autovacuum_vacuum_scale_factor=0.02, autovacuum_analyze_scale_factor=0.01, autovacuum_vacuum_insert_scale_factor=0.02);
