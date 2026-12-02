-- Timeouts de 8 s nos picos (plano Micro, 1 GB de RAM).
--
-- As leituras de peças, lotes e alertas conferem o setor de cada linha em
-- private.ws_ownership. Pelo índice primário (relation_name, resource_id) cada
-- conferência custa ~5 páginas (4 níveis de árvore + a linha). Índices parciais
-- por relação, com relation_name na chave e sector_id incluído, permitem
-- leitura só do índice. Nada muda em quem pode ver o quê: são só caminhos de busca.
--
-- Medido em produção (2026-12-02, mesmo usuário e setor), páginas por chamada:
--   get_consultation_lot_loads_v1 (6 lotes)   104 mil -> 26 mil
--   get_mes_dashboard_summary_v1              195 mil -> 48 mil
--   get_order_consultation_view_v2              84 mil -> 81 mil
--
-- CREATE INDEX CONCURRENTLY não roda dentro de transação: aplicar cada comando
-- separadamente (foi assim que entrou em produção).
--
-- Testado e descartado: SET work_mem nas funções do painel do MES. O transbordo
-- de ~21 MB para o disco não depende de work_mem; o ajuste foi revertido.

create index concurrently if not exists ws_ownership_pieces_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'production_pieces';

create index concurrently if not exists ws_ownership_alert_logs_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'alert_logs';

create index concurrently if not exists ws_ownership_lots_ios_idx
  on private.ws_ownership (resource_id, relation_name) include (sector_id)
  where relation_name = 'production_lots';

-- Protótipo substituído pelo de cima. Em produção ainda existe porque a remoção
-- pede confirmação no conector do Supabase e ela não chegou ao usuário; é
-- inofensivo (8 MB). Remover quando possível:
drop index concurrently if exists private.ws_ownership_pieces_cover_idx;
