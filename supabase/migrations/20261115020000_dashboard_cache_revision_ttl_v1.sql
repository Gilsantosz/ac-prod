-- Painel: cache das baixas confirmadas válido enquanto os dados não mudarem.
--
-- Medido em 14/11/2026 (22:41, sem bipagem): uma abertura do Painel recalculou o
-- manifesto do dia (6 lotes) e o do histórico (22 lotes), um lote por vez, ~2-3 s
-- cada: ~80 s até o último gráfico. O cache anterior (18:46/19:11) existia, mas o
-- teto fixo de 15 minutos o descartava mesmo sem nenhuma mudança nos dados.
--
-- O token do cache já muda quando qualquer fonte do cálculo muda: revisão de cada
-- lote geral (peças, lotes, lançamentos, leituras, decisões, evidências, PCP,
-- imagens, eventos de lote), revisão global (células, perfis, setores, roteiro),
-- versão das funções e o perfil do usuário. Conferido no banco: as 17 tabelas lidas
-- por manifest_v2/batch_v2 têm gatilho de revisão, e nenhuma das duas usa o relógio.
-- O teto passa de 15 minutos para 12 horas: lote que não muda volta do cache em
-- milissegundos; lote em produção continua sendo recalculado a cada mudança.
--
-- Não altera manifest_v2/batch_v2 nem o marcador de release (que não sela esta função).
-- Revertível por supabase/rollbacks/20261115020000_dashboard_cache_revision_ttl_v1.sql
SET lock_timeout='5s';

INSERT INTO private.function_definition_backups_v1(name, migration, definition)
SELECT 'private.dashboard_external_completion_cached_v1(text,date,date,uuid)', '20261115020000',
  pg_get_functiondef('private.dashboard_external_completion_cached_v1(text,date,date,uuid)'::regprocedure)
ON CONFLICT DO NOTHING;

DO $patch$
DECLARE def text;
  before_text constant text := $t$cached.computed_at > clock_timestamp()-interval '15 minutes'$t$;
  after_text constant text := $t$cached.computed_at > clock_timestamp()-interval '12 hours'$t$;
BEGIN
  def := pg_get_functiondef('private.dashboard_external_completion_cached_v1(text,date,date,uuid)'::regprocedure);
  IF strpos(def, after_text) > 0 THEN RETURN; END IF; -- já aplicado
  IF (length(def) - length(replace(def, before_text, ''))) / length(before_text) <> 1 THEN
    RAISE EXCEPTION 'DASHBOARD_CACHE_TTL_DRIFT';
  END IF;
  EXECUTE replace(def, before_text, after_text);
END
$patch$;
