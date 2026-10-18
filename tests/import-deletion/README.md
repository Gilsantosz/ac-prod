# Exclusão/cancelamento canônico de importação PCP

`node tests/import-deletion/database.mjs` executa PostgreSQL isolado (PGlite), com a fonte anterior capturada de produção, 35 tabelas/866 colunas e 115 relações/chaves do grafo relevante. Não utiliza registros reais nem conexão remota.

O ensaio cobre exclusão atômica sem produção, cancelamento idempotente com leituras/eventos/entradas/produção manual/outbox/ledger externo, isolamento de setor e permissão, ordens compartilhadas, recibo durável e identidade exata dos objetos de storage, rollback e um lote sintético de 2.701 peças. A existência dos índices de FK é verificada. Seus tempos não representam capacidade ou latência de coleta em produção.

As tabelas privadas de recibos são intencionalmente retidas no rollback, assim como os índices não únicos de FK. O rollback restaura somente a função anterior e revoga os caminhos adicionais de cleanup. Nenhum histórico produtivo deve ser apagado para contornar uma FK.
