# Busca das leituras por peça — 26/09/2026

A validação do roteiro consultava as leituras aprovadas usando um índice que
começava por célula e lote, deixando `piece_id` na terceira posição. O índice
único existente exclui `step_name IS NULL`; não atende a consulta geral sem
essa restrição. Foi acrescentado um índice por peça e status, incluindo a etapa.
As regras de decisão, unicidade e RLS permanecem as mesmas.

## Validação e aplicação

- Laboratório isolado: EXPLAIN ANALYZE confirmou a troca do índice anterior
  por `idx_stage_readings_piece_status`; 5,540 ms antes e 0,094 ms depois nessa
  amostra. Reversão e reaplicação passaram. Isto não é percentil de carga.
- Supabase ac-prod: migration `20260926182725_stage_reading_piece_access`
  aplicada em 26/09/2026 às 18:27 UTC. Índice `indisvalid=true` e `indisready=true`.
- EXPLAIN ANALYZE da consulta representativa no banco hospedado confirmou
  `Index Only Scan` no novo índice. A amostra passou de 12,604 ms para 2,631 ms;
  cache e concorrência diferem entre as amostras, portanto não se infere delas
  uma porcentagem garantida de aceleração.
- Zero projeções pendentes na conferência após aplicação.
- A correção já atende os dois sites que usam o banco compartilhado. Não há
  variável, segredo, plano pago ou configuração adicional para o usuário.

A carga global de 2.000 coletas/min continua reprovada no laboratório. Este
índice corrige um acesso comprovadamente inadequado e não altera esse parecer.
O gateway experimental, o tamanho dos lotes do projetor e a comparação de
publicações Realtime não fazem parte desta entrega.
