# Prévia de faltantes e proteção de atualizações — 30/10/2026

Três tentativas de `preview_external_packaging_v1` falharam com HTTP 400 e SQLSTATE `21000`, entre 19:41 e 19:42 UTC. O erro real foi `UPDATE requires a WHERE clause`, na atualização da tabela temporária `external_packaging_population` introduzida pela memoização do planejador.

A conexão PostgREST do papel `authenticator` pré-carrega `supautils, safeupdate`. A conexão administrativa usada nas medições anteriores pré-carrega apenas `supautils`, e trocar o papel com `SET ROLE` não carrega extensões da abertura de sessão. Por isso as medições anteriores não reproduziram essa proteção.

A correção adiciona ao `UPDATE` temporário o filtro:

```sql
WHERE p.before_state->>'pcp_import_batch_id'=p_batch_id::text
```

A população já é capturada por `production_pieces.pcp_import_batch_id=p_batch_id`, e `before_state` é o snapshot integral dessa mesma peça. O filtro preserva exatamente a população autorizada. Não altera a configuração do `safeupdate`, permissões, regras de faltantes, normalização, decisões ou arquivos.

## Evidência e limites

- 89 verificações em 17 cenários PostgreSQL isolados passaram, incluindo o hotfix após a memoização, igualdade integral do JSON e dos fingerprints, metadados, filtro por lote e rollbacks em ordem. ESLint passou.
- A RPC pública de prévia, executada com `SET LOCAL ROLE authenticated`, as reivindicações e o setor do responsável pelo arquivo salvo, terminou em **3.850,9 ms**. Retornou `preview`, 3.061 peças, 42 faltantes físicas, 11 faltantes documentadas por pedido e `can_apply=true`.
- Esse teste executou rollback: não confirmou o arquivo em definitivo. A prévia continuou em `preview` e o CSV anterior permaneceu ativo.
- O conector administrativo não permite `LOAD 'safeupdate'`; o hook nativo não foi executado nesses testes. A [fonte oficial da proteção](https://github.com/eradman/pg-safeupdate/blob/master/safeupdate.c) foi inspecionada: ela rejeita `UPDATE` quando a árvore da consulta não possui condição `quals`. O filtro explícito corrige precisamente essa condição, sem desativar a proteção.

Aplicada no Supabase `uozuzdfvnufsjsonswag` a migração `20261030195103_external_packaging_preview_safeupdate_scope.sql`. Ela valida a definição anterior, substitui exclusivamente o trecho esperado, preserva os metadados e valida o hash resultante. O rollback correspondente está em `supabase/rollbacks/` e deve preceder o rollback da memoização.

Definição anterior: `bfae5abe581cc6ff5d94b0e9f15c5bd0`. Definição corrigida: `0401322fee4686e13284fa6f033c1c5e`. OID `1445673`, proprietário `postgres`, ACL privada e configurações da API foram conferidos após a aplicação.
