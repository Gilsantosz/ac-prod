# Lotes visíveis por perfil: mesma regra, menos trabalho por pedido (24/12/2026)

Migração `20261224060000_readable_lots_fast_rule_v2.sql`. Situação em 24/12/2026: aplicada no banco de teste;
**não aplicada na produção** (aguarda aprovação).

## O problema

Para quem não é administrador, todo pedido que passa pela tabela de lotes chama
`public.current_profile_readable_lot_ids()`, que monta a lista de lotes que o perfil pode ver. O resultado só é
guardado dentro da mesma transação, então cada pedido da API refaz a conta. Medido na produção em 23/12, com
1.264 lotes: de 283 a 340 ms e 107.674 páginas de memória por pedido.

| Etapa da conta original | Tempo | Páginas |
|---|---|---|
| Procurar, em 1.230 lotes, uma peça ainda numa etapa atendida pelo perfil | 141 ms | 65 mil |
| Tipos de rota das peças concluídas (dicionário de prefixos) | 78 ms | 9 mil |
| Conferir, em 1.131 lotes, a conclusão pela embalagem externa | 69 ms | 28 mil |
| Acesso direto pela célula | 34 ms | 5 mil |

## O que mudou

A regra é a mesma; muda o caminho da consulta dentro de `private.current_profile_readable_lot_ids_uncached_v1()`.

1. **Peça em etapa atendida.** Em vez de ler todas as peças do lote, uma busca por (lote, etapa) no índice
   `consultation_planned_stage_lookup_v3`, para cada etapa atendida. A busca fica isolada com `OFFSET 0`: escrita
   como junção simples, o planejador lia todas as peças do lote antes de conferir a etapa e a consulta ficava
   sete vezes mais lenta nos dados do banco de teste.
2. **Tipos de rota.** Em vez de ler todas as peças concluídas, um salto de índice por rota distinta, no índice novo
   `production_pieces_completed_route_types_v1`. O conjunto passa a ser o de todos os setores. Não altera o
   resultado: ele só serve de dicionário (prefixo de rota para códigos e etapas), e um prefixo só é procurado
   quando é o começo da rota de uma peça concluída e embalada do próprio lote.
3. **Acesso direto.** Sai a junção com a lista de células, que repetia a condição `= ANY(allowed_cells)`.
4. **Perfil sem etapa atendida.** As duas conferências por peça não podem ser verdadeiras e não são feitas.

O trecho da conclusão pela embalagem externa tem o texto original. A função pública, o cache por transação e
`private.current_profile_readable_lot_ids_among_v1` não mudam. A regra original fica instalada como
`private.current_profile_readable_lot_ids_reference_v1()`: responde no lugar da nova se o índice novo não estiver
válido e serve de comparação.

## Como foi provado

- `tests/database/readable-lots-fast-rule.test.mjs` instala a regra original e a nova lado a lado num Postgres
  isolado e compara as duas, inclusive linhas repetidas: 29 casos negativos da conclusão externa, 13 do ramo de
  etapa, as seis origens do acesso direto, o caso sem o índice e 250 cenários sorteados (2.258 comparações).
  Com `LEOFLOW_READABLE_LOTS_WORLDS=3000`: 26.273 comparações, nenhuma diferença.
- O teste foi conferido contra nove versões estragadas de propósito da regra nova; reprovou as nove.
- No banco de teste, com as funções instaladas: 63 perfis ativos nos dois setores, 126 pares, 126 iguais (a função
  pública também). Os validadores `collection_piece_status_contract_valid_v1`,
  `collection_piece_details_contract_valid_v1` e `file_job_context_trusted_v1` continuam verdadeiros.

## Tempos medidos no servidor de teste

| Dados | Regra original | Regra nova |
|---|---|---|
| Dados reais do teste: 138 lotes, nenhum concluído pela embalagem externa | 10 ms | 11 ms |
| 538 lotes, 400 concluídos pela embalagem externa, 30.800 peças concluídas | 270 ms | 93 ms |
| 938 lotes, 800 concluídos pela embalagem externa, 61.600 peças concluídas | 540 ms | 176 ms |

As duas últimas linhas usam dados criados e desfeitos na mesma transação. O ganho vem dos lotes concluídos pela
embalagem externa, que o banco de teste não tem; com os dados reais de lá as duas regras empatam. Para a
produção, pela proporção medida, a expectativa é de cerca de 0,3 s para cerca de 0,1 s por pedido. Esse número só
se confirma medindo com os dados reais.

## Comparar em qualquer banco

Depois de aplicada a migração, para um perfil e um setor (numa transação):

```sql
select set_config('request.jwt.claims', json_build_object('sub', '<perfil>', 'role', 'authenticated')::text, true),
       set_config('request.jwt.claim.sub', '<perfil>', true),
       set_config('request.jwt.claim.role', 'authenticated', true),
       set_config('request.headers', json_build_object('x-client-info', 'acprod-workspace/1/<setor>')::text, true);
select array(select x from private.current_profile_readable_lot_ids_reference_v1() x order by 1)
     = array(select x from private.current_profile_readable_lot_ids_uncached_v1() x order by 1) as iguais;
```

## Aplicação na produção (quando aprovada)

1. Criar o índice fora de transação, para não travar gravações em peças:
   `CREATE INDEX CONCURRENTLY IF NOT EXISTS production_pieces_completed_route_types_v1 ON public.production_pieces USING btree (route_steps) WHERE is_active IS TRUE AND status='completed' AND packaging_status='packed';`
2. Ensaio descartado: aplicar a migração, comparar a regra original e a nova para todos os perfis ativos em todos
   os setores, medir, e desfazer a transação. Qualquer diferença cancela.
3. Aplicar a migração e repetir a comparação com as funções instaladas.

## Como desfazer

`supabase/rollbacks/20261224060000_readable_lots_fast_rule_v2.sql`: devolve o texto original da função a partir do
diário (`private.file_job_contract_journal_v1`, nome `readable_lots_fast_rule_v2`), devolve a impressão digital
anterior no contrato e remove a cópia de referência e o índice. Não apaga dado.
