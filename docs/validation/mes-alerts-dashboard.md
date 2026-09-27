# Dashboard dos alertas MES

O acesso fica em **Alertas MES → Dashboard de Alertas**, na rota `/alertas-mes/dashboard`. A rota herda `view_mes_alerts`. São usados os componentes, cores, bordas e temas existentes.

Os quatro indicadores, gráficos por tipo/situação/dia e ranking de células abrem os alertas do recorte. Cada ocorrência abre o mesmo detalhe operacional da central: pedido, cliente, medida, código da peça e ações de reposição, quando aplicáveis. O modo de detalhe não dispara diagnóstico nem consulta uma segunda lista. Filtros de célula, gravidade, tipo, lote geral e pedido/cliente afetam indicadores e detalhes. O modal permite carregar todos os resultados, em blocos de 40.

A consulta usa o cliente Supabase autenticado e as políticas RLS existentes de `alert_logs`, com paginação estável por ID. Erros interrompem o resultado completo. Há proteção explícita para volumes acima de 20.000 alertas, sem apresentar totais parciais. A atualização é a cada 15 segundos enquanto a página está ativa, no mesmo cache da central e do sincronizador existente.

O indicador Peças retidas soma somente `piece_count` das retenções ativas. Não representa peças distintas: uma peça pode constar em mais de uma retenção. A evolução mostra 14 dias completos de calendário até hoje, usando America/Sao_Paulo, incluindo dias sem alertas.

A nomenclatura do cliente passa a ser Pedido nas telas, etiquetas e exportadores alterados. Mensagens históricas de alertas são normalizadas apenas na apresentação; identificadores internos e arquivos importados permanecem compatíveis. O ajuste no template compartilhado de e-mail depende da próxima publicação da função correspondente.

Validação reproduzível:
- `npm run test:unit -- src/lib/mesAlertsDashboard.test.js src/components/traceability/OperationalAlertsPanel.test.jsx src/config/appRoutes.test.js`
- `node scripts/mes-alerts-dashboard-smoke.mjs`: páginas e diálogos reais, dados sintéticos; acesso pelo botão, filtros, recortes, paginação do modal, cliques SVG, detalhes de retenção/duplicidade/código não registrado, erro de consulta, temas claro/escuro e larguras 390/1280 px.
- `npm run lint`, `npm run typecheck`, `npm run build` e contrato estático do rollout.

Somente consultas de catálogo e agregação no Supabase durante o desenvolvimento. Sem DDL, alteração de política ou escrita em dados produtivos. Testes de navegador bloqueiam conexões externas e mutações. Capturas/resultados são publicados como artefato do workflow de validação.
