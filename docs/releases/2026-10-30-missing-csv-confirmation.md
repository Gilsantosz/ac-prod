# Confirmação de faltantes por CSV — 30/10/2026

O arquivo `15974.11.csv` gerava a prévia do lote 15974, mas duas confirmações falharam com SQLSTATE `57014` e HTTP 500 perto do limite de oito segundos. A prévia permanecia salva, sem confirmação.

O planejador consultava repetidamente a normalização canônica dos roteiros por peça e por etapa. Agora resolve cada valor distinto uma vez na população autorizada e materializa a classificação de conflitos. Mantém as regras da função normalizadora, os roteiros originais, os snapshots e o fingerprint integral.

A proteção contra reposições criadas depois do CSV também gastava 3.466,6 ms em um `OR` correlacionado. Ela passa a filtrar as solicitações novas uma vez e compara separadamente as três referências canônicas. A proteção e suas exceções permanecem; não são adicionados índices ou caches globais.

## Validação

- 217 verificações em 48 cenários PostgreSQL isolados: equivalência integral dos resultados e fingerprints, aliases, etapas nulas/inativas, conflitos, quantidades, referências de reposições, datas, exceções, autorização, metadados, aplicação e rollback.
- ESLint dos dois testes passou. Ambos foram adicionados ao workflow de validação do banco.
- No lote real de 3.061 peças, o planejador terminou em 2.904,4 ms; o fingerprint das decisões (`fa0761f397e1e69161b3610d1f0034d1`) e o JSON completo (`e40651db24898d5141a1edecffd51ded`) coincidiram com a versão original.
- A confirmação pública completa foi testada com rollback: 6.894,1 ms após a primeira otimização e **2.652,9 ms** após ambas. O teste não confirmou o arquivo em definitivo: sua prévia e o CSV ativo anterior foram conferidos após o rollback.
- O resultado continua com 42 faltantes físicas e 11 faltantes documentadas por pedido, sem conflitos; nenhum dado de produção foi alterado pelos testes.

## Aplicação e reversão

Aplicadas no Supabase `uozuzdfvnufsjsonswag`:

- `20261030183708_external_packaging_planner_memoization.sql`
- `20261030184716_external_packaging_age_guard_set_lookup.sql`

Cada migração valida a definição e os metadados anteriores, usa `CREATE OR REPLACE` e comprova a preservação de OID, proprietário, ACL, volatilidade, segurança e `search_path`. As funções públicas e a definição do confirmador permanecem iguais. Os scripts correspondentes em `supabase/rollbacks/` restauram as definições anteriores com as mesmas proteções; não removem arquivos, decisões ou auditoria.

Hashes das definições aplicadas: planejador `bfae5abe581cc6ff5d94b0e9f15c5bd0`; proteção temporal `0f3ebc29f1616773e40c4137d095a03d`. A correção está ativa nas RPCs já usadas pelo sistema.

Complemento posterior: a conexão administrativa dessas medições não pré-carregava a proteção `safeupdate` usada pela API. O `UPDATE` temporário passou a incluir filtro explícito por lote na migração `20261030195103`; ver [correção da prévia de CSV](2026-10-30-csv-preview-safeupdate.md). A definição final do planejador é `0401322fee4686e13284fa6f033c1c5e`, e seu rollback deve ser executado antes do rollback da memoização.
