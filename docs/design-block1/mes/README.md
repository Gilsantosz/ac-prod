# Dashboard e central de alertas MES

Base: `50d48531877a8258e36d12fe015f5cc2eb7c620b`, branch `codex/leoflow-reference-block1-20261102`. Referência recebida: [imagem 5](reference.png). Rotas: `/alertas-mes/dashboard` e `/alertas-mes`. A revisão visual posterior à auditoria usa a fonte `bbd49efa13c78f23844604c85a20a294ad0e0438` como limite de preservação; a comparação antes/depois continua usando a base 50d4853.

## Auditoria e composição

| Elemento da referência | Lacuna da base | Implementação |
| --- | --- | --- |
| Título, período, célula, tipo e atualizar na primeira faixa | Sem período; ações separadas dos filtros | Faixa compacta com período real de 7 dias por padrão, 14 dias, hoje e histórico completo; célula/tipo/atualizar preservados. |
| Busca, situação, nível e responsável na segunda faixa | Sem situação; filtros ocupavam um painel extra | Busca real de pedido/cliente/descrição, situação e gravidade; lote geral preservado em “Mais filtros”. Responsável depende de atribuição explícita no resumo completo. |
| Quatro indicadores com minicurvas | Os gráficos dividiam o mesmo grid dos indicadores; grandes espaços vazios | Quatro indicadores numa faixa própria e minicurvas derivadas dos grupos diários completos. Nenhuma porcentagem fictícia de comparação. |
| Quatro gráficos alinhados | Barras verticais; células em lista; gráficos divididos em duas linhas; tendência única em área | Barras horizontais por tipo e célula, donut com legenda à direita e evolução com três séries. Todos os recortes e cliques continuam abrindo as ocorrências reais. |
| Tabela com dez colunas e paginação | Seis colunas e corte fixo nas primeiras oito ocorrências | Data/hora, pedido, cliente, célula, tipo, descrição, situação, nível, responsável e ação; Atalhos numerados 1/2/3 e 5/10/20/40 linhas por página sobre a paginação real do servidor. |
| Central operacional coerente | Cartões grandes, superfícies divergentes e assinatura interna sempre exposta | Mesma paleta e indicadores; filtros e ações preservados; cabeçalho único com ações, cartões compactos, metadados em faixa, diagnóstico/histórico ao lado no desktop e abaixo no móvel. Assinatura disponível no disclosure “Identificação do alerta”. |

No desktop, os quatro gráficos ficam na mesma faixa. Em 390 px, os indicadores ficam em duas colunas, os gráficos numa coluna e a tabela tem rolagem horizontal interna, mantendo as dez colunas e a ação de detalhes.

## Dados e limites reais

- Os totais continuam usando `get_mes_dashboard_summary_v1` com `complete=true`; nenhum total é calculado a partir de uma página de ocorrências. As quantidades de retenção podem incluir a mesma peça em grupos diferentes, conforme a regra existente.
- A RPC de resumo conserva grupos por dia nos últimos 15 dias. O recorte de 7/14 dias usa esses grupos completos em `America/Sao_Paulo`; o histórico completo conserva todos os grupos, inclusive os mais antigos sem dia individual. A evolução do histórico mostra somente os últimos 14 dias.
- A lista usa a mesma RPC `get_mes_dashboard_alerts_v1`, com filtro PostgREST do intervalo antes da contagem exata e da paginação de 40 linhas. O filtro cobre `triggered_at` e, quando nulo, `created_at`; não há consultas por dia nem transferência do histórico inteiro.
- As minicurvas e as três linhas representam **registros criados em cada dia, classificados pela situação atual**. Não há histórico suficiente para mostrar transições de situação ou variação percentual sobre um período anterior. A explicação fica disponível na própria tela.
- O produtor e o resumo atuais não informam responsável. Nessa situação o filtro fica desabilitado, com explicação acessível, e a tabela mostra “Não informado”. Último operador não é apresentado como responsável. Se o resumo completo informar `metadata.responsible_name`, o filtro usa esses grupos completos e aplica a mesma atribuição à consulta paginada antes de contar; esse percurso foi exercitado somente com fixture sintética.
- “Ativo” e “Resolvido” são as situações reais do contrato atual. Não foram fabricadas situações intermediárias ou categorias de alerta do exemplo visual.

## Preservação

[Recibo de integridade](preservation.json): arquivo `MesAlertFullDetailDialog.jsx`, todos os diálogos inline de detalhe/resolução da central, modal de recortes do dashboard, regras e política de consultas, rotas e proteção de acesso preservados byte a byte em relação à fonte auditada bbd49ef. O arquivo de rotas difere de 50d4853 pela ativação autorizada do acesso “Dashboard MES” no menu, com a mesma permissão `view_mes_alerts`; esta revisão visual não o modifica. Os handlers operacionais anteriores ao render também permanecem byte a byte iguais. Não há migrações, alteração de permissões ou integrações novas.

A apresentação da central é opt-in (`presentation="reference"`); os usos embutidos e o modo `detailsOnly` conservam sua apresentação anterior. Abrir detalhes, detalhamento completo, resolução com observação, reposição, diagnóstico, histórico, filtros de pedido/lote e escopo por célula continuam usando os handlers existentes.

## Evidência local

Todas as imagens usam dados sintéticos. Não são números de produção nem uma reprodução dos valores do mockup. O harness importa os componentes reais, substitui os serviços por fixtures, bloqueia rede externa e qualquer método diferente de GET/HEAD. A folha de fontes remota recebe resposta CSS vazia local; nenhuma requisição sai para esse serviço. A base é carregada dos arquivos congelados do SHA acima, sem trocar o checkout.

| Recorte | Antes | Depois |
| --- | --- | --- |
| Dashboard 1440 claro | [antes](before/dashboard-1440-light.png) | [depois](after/dashboard-1440-light.png) |
| Dashboard 1440 escuro | [antes](before/dashboard-1440-dark.png) | [depois](after/dashboard-1440-dark.png) |
| Dashboard 390 claro | [antes](before/dashboard-390-light.png) | [depois](after/dashboard-390-light.png) |
| Dashboard 390 escuro | [antes](before/dashboard-390-dark.png) | [depois](after/dashboard-390-dark.png) |
| Central 1440 claro | [antes completo](before/operational-1440-light.png) | [depois completo](after/operational-1440-light.png) · [primeira tela](after/operational-top-1440-light.png) |
| Central 1440 escuro | [antes completo](before/operational-1440-dark.png) | [depois completo](after/operational-1440-dark.png) · [primeira tela](after/operational-top-1440-dark.png) |
| Central 390 claro | [antes completo](before/operational-390-light.png) | [depois completo](after/operational-390-light.png) · [primeira tela](after/operational-top-390-light.png) |
| Central 390 escuro | [antes completo](before/operational-390-dark.png) | [depois completo](after/operational-390-dark.png) · [primeira tela](after/operational-top-390-dark.png) |

Recibos: [base](before/results.json), [interface e comportamentos](after/results.json), [40 testes focais](unit-results.json), [7 testes de apresentação repetidos após o ajuste visual](presentation-unit-results.json), [19 testes da revisão de paridade](parity-unit-results.json), [smoke MES existente](legacy-smoke/results.json), [catálogo e hashes](evidence-manifest.json).

A captura verifica os seis rótulos de tipo e sete de célula, sem cortes fora do SVG, e aguarda a geometria SVG estabilizar e os marcadores aparecerem; não usa uma espera fixa inferior à duração da animação. O teste de interface verifica situação, período, responsável atribuído em fixture, busca vazia, filtro de lote em “Mais filtros”, salto direto para a página 3, limites da paginação, código rastreável/medidas/pedido no detalhe, duplicidade e abertura/cancelamento da resolução sem enviar. O smoke anterior mantém seus casos de cliques SVG, recortes, todas as páginas, detalhes, escopos e falha de leitura.

Reprodução local, sem dados reais:

```sh
MES_REFERENCE_PHASE=before node scripts/mes-reference-review.mjs
node scripts/mes-reference-review.mjs
PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' MES_DASHBOARD_PORT=4203 MES_DASHBOARD_ARTIFACTS=docs/design-block1/mes/legacy-smoke node scripts/mes-alerts-dashboard-smoke.mjs
```

Cada comando usa um servidor isolado na porta 4203; execute-os sequencialmente. O watch/HMR fica desativado apenas no harness: nos ensaios com HMR ativo, edições concorrentes reiniciaram a página e o MemoryRouter retornou à rota inicial durante a paginação. A execução final mantém o runtime estável, com as mesmas asserções e cliques nativos. Esta evidência valida as páginas e os handlers com fixtures locais. Não comprova autenticação real, dados de produção, publicação ou SHA servido.
