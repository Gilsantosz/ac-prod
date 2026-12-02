-- Timeouts de 8 s nos picos (plano Micro, 1 GB de RAM).
--
-- As leituras de peças, lotes e alertas conferem o setor de cada linha em
-- private.ws_ownership. Pelo índice primário (relation_name, resource_id) cada
-- conferência custa ~5 páginas (4 níveis de árvore + a linha). Índices parciais
-- por relação, com sector_id incluído, permitem leitura só do índice e árvores
-- mais baixas. Nada muda em quem pode ver o quê: são só caminhos de busca.
--
-- CREATE INDEX CONCURRENTLY não roda dentro de transação: aplicar cada comando
-- separadamente (foi assim que entrou em produção em 2026-12-02).

create index concurrently if not exists ws_ownership_pieces_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'production_pieces';

create index concurrently if not exists ws_ownership_alert_logs_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'alert_logs';

create index concurrently if not exists ws_ownership_lots_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'production_lots';

-- O painel do MES lê todos os alertas do setor (~19 mil linhas com metadata) e
-- a função não é inline (tem SET search_path), então o resultado vai para um
-- tuplestore. Com work_mem de 3,5 MB ele transbordava ~21 MB para o disco a
-- cada chamada. 32 MB só para esta função mantém tudo em memória.
alter function public.get_mes_dashboard_alerts_v1(jsonb) set work_mem = '32MB';
