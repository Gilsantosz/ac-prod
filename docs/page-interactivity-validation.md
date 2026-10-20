# Validação local de páginas e interatividade

O smoke `tests/e2e/page-interactivity.spec.js` abre o aplicativo real em Chromium,
incluindo AuthProvider, workspace, layouts, Router, componentes das páginas e
chunks de navegação. As páginas não são substituídas por componentes falsos.
Somente as fronteiras HTTP/WebSocket são simuladas, com identidades sintéticas e
bases vazias ou pequenas. Nenhuma credencial real é necessária.

O catálogo contém **42 rotas de página**: 36 protegidas ativas, 3 públicas e 3 em
standby. São 41 componentes distintos, pois `/usuarios` e `/envio-relatorios`
compartilham `Users`. Um teste compara o catálogo com `src/App.jsx` e falha caso
uma rota de página seja removida ou adicionada sem revisão do smoke.

## Alcance das verificações

- Todas as rotas ativas: título específico da página, ausência de erro JavaScript
  não tratado e carregamento do layout de navegação quando aplicável.
- Campos de texto locais disponíveis: digitação, conferência do valor e limpeza.
  Campos de coleta/leitura e páginas de posto são excluídos dessa digitação.
- Páginas públicas: campos de login e recuperação editáveis; link de redefinição
  ausente tratado sem enviar recuperação ou alterar senha.
- Standby: redirecionamento para o painel, conforme a configuração atual.
- Autorização: operador sem `view_users` recebe `Acesso Restrito` em `/usuarios`.
- Navegação pendente: o download do módulo real `Operators.jsx` fica bloqueado;
  o menu continua visível e abre Setores antes da liberação. Depois de liberar,
  Operadores abre e sua busca aceita digitação.
- Prévia PCP: arquivo sintético de 30.000 linhas cria um Worker real. Com o
  primeiro download desse Worker bloqueado, o timer do navegador continua
  avançando e o menu abre Operadores, onde a busca é editável. Ao voltar ao PCP,
  a mesma fonte é retomada por outro Worker e a prévia das 30.000 peças fica
  pronta, sem confirmar a importação ou enviar registros ao servidor.
- Toda chamada para outro domínio é bloqueada; Supabase é respondido pela fixture.
  WebSockets são fechados. Tentativas de mutação de negócio são recusadas e fazem
  o teste falhar. O processo de autenticação usa somente uma sessão sintética.

O anexo `all-route-smoke.json` registra a verificação por rota e o tempo observado
na máquina de teste. Esses tempos incluem servidor Vite de desenvolvimento,
abertura de documento e transformação de módulos. **Não medem a latência de
produção nem estabelecem capacidade ou SLO.**

## Matriz completa de páginas

Em todas as linhas ativas, o novo smoke verifica abertura do componente real.
As suítes na última coluna são cobertura complementar existente, não uma afirmação
de que todo fluxo de negócio da página foi reproduzido neste smoke.

| Rota | Público ou perfil | Ações importantes para o operador | Cobertura complementar existente / limite |
| --- | --- | --- | --- |
| `/login` | Pública | Preencher credenciais, entrar | Smoke edita e verifica botão; AuthContext e AuthRouteBoundary cobrem estados de sessão |
| `/forgot-password` | Pública | Preencher e-mail, solicitar link | Smoke verifica campo e botão; envio de e-mail não executado |
| `/reset-password` | Pública | Validar link e definir senha | Smoke verifica link ausente; não altera senha |
| `/` | Autorizado | Filtros, gráficos, atualizar, exportar, mover painéis | `indicatorFilters`, `SortablePanels`, `chartRendering`, `ExportMenu`, `GeneralLotProgressPanel` |
| `/quiosque` | Autorizado | Selecionar setor/célula, alternar TV | `indicatorFilters`, `TvBrandHeading`; fullscreen físico não validado |
| `/resumo-diario` | Autorizado | Período, atualização e exportação | `DailySummary`, `ReportProductionDashboard` |
| `/oee` | Autorizado | Filtros e atualizar indicadores | `indicatorFilters`, `sector-switching.spec.js` |
| `/entrada` | Operacional | Login do posto, selecionar peças, apontar | `ProductionForm`, `ManualEntryForms`; smoke não faz apontamento |
| `/ocorrencias` | Autorizado | Filtros, detalhes, ocorrência/parada | `sector-switching.spec.js` abre insights; mutações não cobertas pelo novo smoke |
| `/celulas-metas` | Administração | Filtros, detalhes, metas e importação | `CellsAndGoals.permissions`, `production-management.spec.js` com dados simulados |
| `/setores` | Administração | Listar e configurar setores/acessos | `sector-switching.spec.js`; smoke não altera configuração |
| `/gamificacao` | Autorizado | Período, ranking, detalhes | `Gamification.theme`, `kanban-gamification.spec.js` |
| `/operadores` | Administração | Buscar, editar operador e vínculos | `Operators.employee`, `production-management.spec.js` |
| `/pessoas-capacidade` | Autorizado | Cobertura, filtros e detalhes | `people-capacity.spec.js`, componentes `people/*` |
| `/ferias` | Autorizado | Planejamento, conflitos, filtros | `people-capacity.spec.js`, `peopleVacationPlanning`, `PeopleVacationPreview` |
| `/calendario-pessoas` | Autorizado | Navegar calendário e detalhes | `people-capacity.spec.js` |
| `/ausencias` | Autorizado | Filtros, detalhes, registro | `people-capacity.spec.js`, `PeopleDeleteDialog`; novo smoke não registra ausência |
| `/capacidade-pessoas` | Autorizado | Cobertura por célula e período | `people-capacity.spec.js`, `PeopleCoverageSummary`, `PeopleCharts` |
| `/usuarios` | Administração | Buscar, permissões e acessos | `Users.permissions`, `PageAccessMatrix.consultation`, `CreateUserModal.sectors`; smoke inclui negação explícita |
| `/envio-relatorios` | Administração | Contatos, grupos e envios | `telegram-reports.spec.js`, `ReportRecipients`, `ReportGroupEditor`; nenhum envio real |
| `/relatorios` | Autorizado | Filtros, abas, gerar/exportar | `indicatorFilters`, `sector-switching.spec.js`; impressão física não validada |
| `/ia-operacional` | Autorizado | Histórico e composição de pergunta | `AiConversationPanel` e `.web`; smoke não chama modelo externo |
| `/rastreabilidade` | Autorizado | Kanban, busca, histórico e detalhes | `Traceability.naming`, `traceability-flow.spec.js`, `kanban-gamification.spec.js`, `LotTimeline.externalHistory` |
| `/consulta-pedidos` | Operacional autorizado | Buscar, selecionar peça, detalhes, PDF/etiquetas, CSV de faltantes | `OrderConsultation.*`, `ExternalPackagingPanel`, `PieceIdentificationCodes`; negócios reais não executados no smoke |
| `/pcp` | PCP autorizado | Arquivo, prévia, importação, histórico e imagens | `PcpImportTab.navigation`, `.identification`, `PromobIntegration.resume`, `.deletion`, `.image-history`, `pcp-gallery.spec.js` |
| `/coleta` | Operacional | Login, leitura e detalhes de peça | `collection-multi-station.spec.js`, `collection-fabric-v3.spec.js`, componentes `collection/*`; nenhuma leitura enviada no smoke |
| `/alertas-mes` | Autorizado | Filtrar, ler detalhe e ação permitida | `alerts-visibility.spec.js`, `OperationalAlertsPanel*`, `MesAlertOverview` |
| `/alertas-mes/dashboard` | Autorizado | Indicadores e filtros | `scripts/mes-alerts-dashboard-smoke.mjs` focal; novo smoke abre a rota real |
| `/reposicao` | Operacional autorizado | Fila, busca por nome/códigos, detalhe, liberar e etiqueta | `ReplacementQueueWorkspace`, `ReplacementOrderTable`, `ReplacementOrderCard`, `ReplacementLabelPreviewModal`; estação com produção requer cenário específico |
| `/reposicao/posto` | Posto operacional | Login do posto, selecionar e concluir etapa | Novo smoke verifica tela de acesso real; fluxo com sessão e filas ricas permanece nas suítes específicas |
| `/qualidade` | Autorizado | Buscar, detalhes e indicadores | `sector-switching.spec.js`; novo smoke não registra reprovação |
| `/rotas-produtivas` | Administração | Listar e configurar sequência produtiva | Novo smoke abre página; edição de rota não coberta por esse teste |
| `/marcenaria` | Operacional | Filtros, detalhes, roteiro de peça | `JoineryWorkbench`; novo smoke não produz ou conclui peça |
| `/integridade-lote` | Autorizado | Selecionar lote, analisar e abrir detalhe | `LotIntegrity`, `.identifiers`, `lot-integrity-load.spec.js` |
| `/acompanhamento-lotes` | Autorizado | Selecionar lote/pedido, gráficos e detalhes | `LotTracking.selection`, `LotTrackingCards`, `OrderPieceIdentifiers`, `lot-tracking-load.spec.js` |
| `/logs-integridade` | Administração | Filtros e leitura de eventos | `sector-switching.spec.js`; novo smoke não produz evento |
| `/logs-sistema` | Administração | Filtros, atualização e detalhe | `sector-switching.spec.js`; novo smoke não escreve logs |
| `/configuracoes` | Administração | Configuração, regras e integrações | `SystemSettings`, `MesRuleSettings`, `mes-rule-settings.spec.js`; novo smoke não salva |
| `/downloads-backups` | Administração | Consultar backups, prévia de exclusão por lote | `ScopedPcpResetDialog`; geração/exclusão real não executadas |
| `/baixa-manual` | Standby | Redirecionar para painel | Smoke verifica redirecionamento; módulo não habilitado |
| `/embalagem` | Standby | Redirecionar para painel | Smoke verifica redirecionamento; módulo não habilitado |
| `/expedicao` | Standby | Redirecionar para painel | Smoke verifica redirecionamento; módulo não habilitado |

## Aliases e redirecionamentos

Os aliases não são contados como novas páginas: `/register`, `/painel`,
`/coleta-rastreabilidade`, `/analise-paradas`, `/analise-tendencia`, `/automacoes`,
`/metas`, `/celulas`, `/rastreabilidade/{kanban,buscar,historico,marcenaria,embalagem,expedicao,alertas}`,
`/pcp/{importar,historico,ordens,logs,backups,configuracoes,manual}`, `/mes`,
`/integracoes/promob`, `/backups`, `/ordens-producao`, `/coleta-codigo-rfid`,
`/entrada-manual`, `/lancamento-manual` e compatibilidade `/ac-prod/*`.
O teste de catálogo exclui somente elementos de redirecionamento declarados no
Router. A autorização e o standby continuam sendo aplicados aos destinos.

## Execução reproduzível

Requer dependências instaladas e Chromium do Playwright. A chave abaixo é falsa e
serve exclusivamente para inicializar o cliente que a fixture intercepta.

```sh
VITE_SUPABASE_URL=https://uozuzdfvnufsjsonswag.supabase.co \
VITE_SUPABASE_ANON_KEY=route-smoke-public-fixture \
npx playwright test tests/e2e/page-interactivity.spec.js --project=chromium --workers=1
```

O próprio teste recusa `baseURL` fora de localhost. Para as suítes de UI e regras:

```sh
npx vitest run --maxWorkers=2
npx playwright test tests/e2e/people-capacity.spec.js tests/e2e/production-management.spec.js tests/e2e/lot-integrity-load.spec.js tests/e2e/lot-tracking-load.spec.js --project=chromium --workers=1
```

`vitest.config.js` inclui arquivos de `src/`. Testes Node e bancos isolados em
`tests/external-reconciliation`, `tests/external-metrics` e `tests/quality` precisam
ser executados separadamente com os comandos de seus respectivos arquivos.

## Limites e gaps

Este smoke demonstra que todas as páginas continuam importáveis, navegáveis e
renderizam suas interfaces com serviços simulados. Não comprova impressão Zebra
física, conteúdo de todos os PDFs, upload de arquivos grandes, todas as combinações
de permissões, integração real de armazenamento ou tempo de resposta de produção.
Esses fluxos exigem suas suítes focais e, quando necessário, conferência controlada
do ambiente publicado. As três rotas em standby são verificadas como bloqueadas,
sem ativar módulos por consequência de uma mudança de performance.

## Resultado observado em 20/10/2026

O grupo de cinco testes de catálogo, páginas, autorização e lazy loading passou
em Chromium local: 36 páginas protegidas ativas, 3 páginas públicas e 3 rotas em
standby; os 29 aliases e a compatibilidade `/ac-prod/*` foram conferidos no Router.
Quatorze páginas permitiram editar um campo de texto local na fixture. O teste
adicional do PCP com 30.000 linhas passou separadamente. Os seis testes usam
componentes reais com serviços simulados e nenhuma mutação de produção.

A execução publica os anexos `all-route-smoke.json` e
`pcp-worker-navigation.json` na pasta de resultados do Playwright. O primeiro
contém o resultado por rota; o segundo registra as duas criações do Worker,
o avanço do timer e a prévia pronta. A edição de buscas e a navegação com trabalho
pendente são provas de interatividade desses cenários locais; não substituem
medições do ambiente publicado sob carga.
