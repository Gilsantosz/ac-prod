# Conciliação externa de faltantes de embalagem

Implementação e operação: `docs/external-packaging-reconciliation.md`.

## Testes isolados

- `node tests/external-reconciliation/database.mjs`: definições canônicas reais em PGlite, autorização, composição completa, identidade exata ou lote/pedido/Item único, dados contraditórios, reposições, projeção canônica, retomada/interrupção, retenção e lote sintético de 2.500 peças com 102 faltantes.
- `EXTERNAL_PACKAGING_SKIP_SCALE=1 node tests/external-reconciliation/database.mjs`: mesmos casos funcionais sem o lote maior.
- `node tests/external-reconciliation/customer-divergence-database.mjs`: executa as definições de produção do planejador, da prévia e da autorização (fixtures em `fixtures/customer-divergence`, conferidas por hash) com a migração `external_packaging_customer_divergence_authorization_v1`. Cobre divergência só de cliente por código de barras, lote + pedido + Item e grupo por quantidade; recusa de operador, gerente, supervisor inativo ou de outro setor, sessão sem senha recente e justificativa curta; reaproveitamento para novos arquivos do mesmo lote; novo bloqueio para outro cliente, outra descrição ou cliente do PCP alterado; auditoria, ACL, idempotência e reversão.
- `node tests/external-reconciliation/operational-metrics-database.mjs`: fallback de etapas especiais, coleta duplicada e origem no histórico.
- `node tests/external-reconciliation/partial-progress-database.mjs`: reproduz o subdimensionamento de baixas em pedidos parciais e a perda do gargalo por união global; valida contagem por raiz/folha canônica, reposições abertas, crédito manual agregado, etapas especiais e expedição pendentes, metadados, recusa de divergência e rollback idempotente.
- `node tests/lot-loading/official-completed-access-database.mjs`: executa a definição real de leitura autorizada antes/depois da migração, comprova a retenção do pedido concluído por relatório oficial e nega acesso sem página, setor, célula ou evidência coerente; uma etapa futura de Expedição não concede acesso. Valida contratos selados, ACL e rollback idempotente sem remover registros.
- Vitest: parser, serviço, painel e histórico externo da peça/lote.

As fixtures de funções foram capturadas de `uozuzdfvnufsjsonswag` e possuem hashes de baseline; não contêm registros reais de clientes. Esquema e fronteiras de autorização são isolados. O refresh PCP no ensaio de 2.500 peças é um gravador de chamadas; seus tempos não comprovam latência em produção ou capacidade de coleta.

A leitura de seleção completa executa a migração `external_packaging_missing_selection` sobre a definição de consulta já atualizada por `external_packaging_optional_barcode`. Também é verificada no modo rápido: 155 faltantes em um lote de 160 peças, IDs completos e estáveis entre páginas de 100/55/0 linhas, separação entre raiz original e folha de reposição, privacidade da prévia por autor, leitura do arquivo aceito por perfis de consulta e isolamento de setor. O harness compara arquivos, decisões, evidências, peças, reposições e fatos produtivos antes/depois das leituras. Verifica preservação da ACL, recusa de divergência de fonte/ACL e rollback idempotente sem apagar auditoria. A fixture que representa um arquivo já aceito altera somente o cabeçalho sintético em memória; as validações operacionais usam separadamente as RPCs canônicas reais do próprio harness.

PGlite nesta versão apresenta limitação na conversão WIN1252. Essa conversão deve ser verificada adicionalmente no PostgreSQL real, por leitura do parser sobre os bytes da amostra, sem aplicar decisões. Nenhum teste conecta o harness a produção.

A amostra recebida em 17/10/2026 sob o nome `comcodigo de barrasm.csv` tinha 102 linhas do lote15924. Seus códigos externos de27dígitos mudam no Promob. O cruzamento alternativo autorizado encontrou90 associações únicas por lote/pedido/Item e12 ausências no PCP, mantidas como pendências. Arquivos reais não são versionados.

Em 18/10/2026, o arquivo de mesmo nome foi substituído por sete faltantes do lote 15921, sem coluna de barcode. Os sete Items completos têm correspondência única, confirmada por descrição/cliente. Os novos cenários isolados também cobrem quantidade inteira positiva e equivalência, multiplicidade, saldo insuficiente, especificações diferentes, evidência agregada e revisão explícita da coleta posterior. O arquivo real não é versionado.
