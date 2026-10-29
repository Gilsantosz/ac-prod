# Leitura de recursos do setor com índice existente

## Causa

A consulta de um lote geral com 3.061 peças levou 4.587 ms no ensaio somente leitura. Na etapa de autorização, `ws_authorized_ownership_v2` leu as 31.744 identidades de peças e buscou 2.401 páginas físicas de `ws_ownership`. A condição `selected IS NULL OR sector_id=selected` fez o plano escolher a chave `(relation_name,resource_id)` em vez do índice já existente `(sector_id,relation_name,resource_id)`.

## Mudança

A view privada separa as duas condições mutuamente exclusivas com `UNION ALL`: uma usa `sector_id=selected` quando há seleção; a outra mantém o acesso anterior sem seleção. Todos os predicados de ator ativo, administrador, papel de serviço, manutenção local e setores autorizados permanecem idênticos. Não há cache de ator, política nova, grant, índice novo, trigger ou alteração de recurso produtivo.

A migração é guardada pelos hashes das definições e pela identidade do owner/ACL/opções. `CREATE OR REPLACE VIEW` preserva OID e dependências. As opções `security_barrier=true` e `security_invoker=false` são declaradas explicitamente para não serem perdidas na substituição. O rollback restaura a definição anterior exata.

## Evidência

- Subconsulta de autorização, cache aquecido: 53,7 ms / 31.373 buffers de heap no plano anterior; 22,9 ms / 1.476 buffers no candidato, usando `Index Only Scan` no índice existente. Isso reduz aproximadamente 95% dos buffers acessados nessa etapa; não equivale a uma redução de 95% no tempo da página inteira.
- Comparação somente leitura em produção: 31.744 identidades antes/depois, zero adicionadas e zero removidas.
- Após aplicar `20261029134900_workspace_owned_read_indexed_branches`, a consulta autorizada do lote **15974** retornou `complete=true` e **3.061 peças em 795,14 ms**. A consulta anterior de 4.587 ms incluía leituras físicas com cache frio; os dois tempos não isolam causalmente o efeito da mudança e não devem ser apresentados como uma redução percentual da página.
- 34 verificações em Postgres isolado/PGlite: identidades e RLS dependente para administrador, gestor, operador, supervisor, ator inativo/desconhecido, seleção ausente/inválida, serviço e anônimo; revogação na mesma sessão; OID/ACL/options; acesso direto negado; rollback e detecção de drift.
- O banco de Pessoas e Capacidade não foi identificado como causa do travamento: estatísticas cumulativas registravam média de 68 ms / máximo 197 ms no snapshot detalhado. Na amostra, havia 18 conexões de um limite de 60 e nenhuma espera longa.

As estatísticas são cumulativas e máximos não são percentis. A medição de autorização isola uma etapa. A verificação posterior confirmou a definição da view com hash `24afd3e8c462486e3238c284a36619f8`, owner `postgres`, os grants anteriores e as opções de segurança preservadas. O SHA-256 do arquivo de migração é `0a47ec6a9acd592bcf98bd3761b8eb6969d4297c5f5e0930bc7d3a334759f4b3`.
