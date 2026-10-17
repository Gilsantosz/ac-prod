# Conciliação externa de faltantes de embalagem

Implementação e operação: `docs/external-packaging-reconciliation.md`.

## Testes isolados

- `node tests/external-reconciliation/database.mjs`: definições canônicas reais em PGlite, autorização, composição completa, identidade exata ou lote/pedido/Item único, dados contraditórios, reposições, projeção canônica, retomada/interrupção, retenção e lote sintético de 2.500 peças com 102 faltantes.
- `EXTERNAL_PACKAGING_SKIP_SCALE=1 node tests/external-reconciliation/database.mjs`: mesmos casos funcionais sem o lote maior.
- `node tests/external-reconciliation/operational-metrics-database.mjs`: fallback de etapas especiais, coleta duplicada e origem no histórico.
- Vitest: parser, serviço, painel e histórico externo da peça/lote.

As fixtures de funções foram capturadas de `uozuzdfvnufsjsonswag` e possuem hashes de baseline; não contêm registros reais de clientes. Esquema e fronteiras de autorização são isolados. O refresh PCP no ensaio de 2.500 peças é um gravador de chamadas; seus tempos não comprovam latência em produção ou capacidade de coleta.

PGlite nesta versão apresenta limitação na conversão WIN1252. Essa conversão deve ser verificada adicionalmente no PostgreSQL real, por leitura do parser sobre os bytes da amostra, sem aplicar decisões. Nenhum teste conecta o harness a produção.

A amostra real `comcodigo de barrasm.csv` tem 102 linhas do lote15924. Seus códigos externos de27dígitos mudam no Promob. O cruzamento alternativo autorizado encontrou90 associações únicas por lote/pedido/Item e12 ausências no PCP, mantidas como pendências. Arquivos reais não são versionados.
