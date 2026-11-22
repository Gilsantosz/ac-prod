-- Índices para as buscas que faziam varredura completa.
--
-- * Busca de peça na coleta/rastreabilidade: or(piece_uid.eq, traceability_code.eq,
--   piece_code.eq). piece_code não tinha índice, então o OR inteiro virava seq scan
--   de production_pieces (~75 mil linhas, 80 ms). Com o índice: BitmapOr.
-- * Fallback case-insensitive (ilike sem curinga) e busca de etiquetas (%termo%):
--   trigram GIN (1,3 ms em vez de seq scan).
-- * FKs cuja tabela pai sofre DELETE ou JOIN: outbox da coleta por operador e
--   alertas por regra.
--
-- Em produção foram criados com CREATE INDEX CONCURRENTLY (sem travar a coleta);
-- aqui ficam com IF NOT EXISTS para reprodução do schema.
create index if not exists idx_production_pieces_piece_code
  on public.production_pieces (piece_code) where piece_code is not null;

create index if not exists idx_production_pieces_codes_trgm
  on public.production_pieces using gin (
    piece_uid extensions.gin_trgm_ops,
    traceability_code extensions.gin_trgm_ops,
    piece_code extensions.gin_trgm_ops);

create index if not exists idx_production_tags_values_trgm
  on public.production_tags using gin (
    tag_value extensions.gin_trgm_ops,
    barcode_value extensions.gin_trgm_ops);

create index if not exists idx_collection_projection_outbox_operator_id
  on public.collection_projection_outbox (operator_id) where operator_id is not null;

create index if not exists idx_alert_logs_rule_id
  on public.alert_logs (rule_id) where rule_id is not null;
