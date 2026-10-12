# Alertas MES: cobertura e interpretação — 11/10/2026

## Resultado real

Consulta somente leitura às 23:21 de Brasília (12/10/2026 02:21 UTC), com o papel `authenticated` e o contexto do setor LSM, usando as mesmas views do cliente. O projeto confirmado é `ac-prod`, referência `uozuzdfvnufsjsonswag`; repositório `Gilsantosz/ac-prod`, aplicação `ac-prod2` / `leoflow.net`.

| Lote geral | Peças elegíveis cobertas | Grupos de retenção |
|---|---:|---:|
| 15587 | 2.115 | 76 |
| 15855 | 2.676 | 62 |
| Avulsas | 24 | 7 |
| Total | 4.815 | 145 |

Os IDs das 4.815 peças elegíveis coincidem com os IDs distintos presentes nas retenções ativas: zero peça elegível ausente e zero peça coberta fora do conjunto elegível. Não havia resolução manual com condição ainda ativa nesse recorte. Os dois lotes citados somam 4.791 peças. O total de 567 alertas ativos inclui 145 retenções agrupadas, 344 falhas de coleta, 76 peças especiais e duas reposições. Esses números representam ocorrências diferentes; especiais e falhas não devem ser somados à quantidade de peças retidas.

O diagnóstico real estava concluindo normalmente; a última detecção dos registros consultados era 23:20:20. A cobertura confirmada é a do setor/células autorizados, não de registros de outros setores ou fora do escopo do sistema.

## Regras conferidas

Retenção: tempo estritamente maior que 4 h em Corte; 8 h em Bordo, Furação e Usinagem CNC; 12 h em Marcenaria e Separação; 12 h em outras etapas elegíveis. A regra usa horas corridas a partir de `production_pieces.updated_at`, inclusive noites/fins de semana, e inclui peças planejadas sem produção iniciada. Embalagem/expedição não são reconciliadas por esse diagnóstico. Peças concluídas, canceladas, expedidas, substituídas ou inativas são excluídas pela RPC de fotografia completa. Retenção gera advertência; idade, isoladamente, não promove a gravidade para crítica.

Lote com prazo anterior ao dia de Brasília e status ainda aberto, ou bloqueado: crítico. Peça especial, retrabalho pendente ou erro de coleta: advertência. Coleta pendente/processando por mais de 15 minutos: advertência. Na última hora, pelo menos cinco rejeições ou dez duplicações na célula: advertência. Reposição solicitada: alta ou crítica conforme prioridade.

A única regra configurada em `automation_rules` era `Aviso de Queda de Produtividade`, ativa, queda de pelo menos 10 pontos percentuais. Ela compara apontamentos manuais consecutivos da mesma célula/dia/turno/unidade, com meta explícita. É avaliada ao salvar produção e não substitui a regra de retenção.

O diagnóstico depende de uma sessão ativa da gestão autorizada e roda a cada cinco minutos; os registros visíveis são consultados a cada 15 segundos. A baixa manual permanece em resolvidos enquanto a mesma condição continua. Falha, fotografia incompleta ou mudança de setor impede a normalização com dados parciais.

## Melhoria de apresentação

Central: indicadores separados para alertas e peças, quantidade de grupos e atalhos por lote geral derivados do resumo completo do servidor, incluindo todas as páginas. Os atalhos abrem somente retenções ativas e a ação de limpar filtros recupera o recorte completo. Erro de consulta não é representado por zero.

Central e dashboard: explicação expansível das regras, agrupamento, atualização e baixa manual. Os limites exibidos e usados pelo diagnóstico compartilham o mesmo módulo. Foi corrigida a legenda que chamava o horário de atualização das peças de “bipagem física”: o dado não prova uma leitura física.

As regras de detecção, assinaturas, gravidades, permissões e ciclo de vida permanecem equivalentes. Nenhuma migração, baixa manual, produção sintética ou envio externo foi usado nesta verificação.

## Validação reproduzível

- `npm run test:unit -- src/lib/mesAlertsDashboard.test.js src/lib/__tests__/mesAlertLifecycle.test.js src/components/traceability/MesAlertOverview.test.jsx src/components/traceability/OperationalAlertsPanel.test.jsx src/components/traceability/OperationalAlertsPanel.scope.test.jsx src/hooks/useOperationalAlertDiagnostics.test.jsx src/lib/automationRules.test.js src/hooks/useAutomationRunner.test.jsx`
- `node tests/alerts/database.mjs`
- `node scripts/mes-alerts-dashboard-smoke.mjs`
- `npx playwright test tests/e2e/alerts-visibility.spec.js --project=chromium`
- `npm run lint`, `npm run typecheck`, `npm run build`, contrato estático e verificação de segredos nos arquivos alterados.

Os testes de navegador usam exclusivamente dados sintéticos e bloqueiam a rede não simulada. A validação real usa o navegador autenticado pelo usuário e consultas de leitura com escopo explícito.

Resultados locais: 77 testes unitários em 12 arquivos; 33 verificações do ciclo/isolamento no banco isolado; quatro cenários de navegador com o bundle completo; smoke de central, dashboard, filtros, paginação e detalhes em 390/1280 px e temas claro/escuro. Lint, typecheck, build, contrato estático, verificação de segredos nos arquivos alterados e os sete gates públicos do workflow de implantação passaram. O primeiro smoke encontrou um timeout isolado no fechamento de detalhe; a reexecução completa passou sem alteração desse comportamento.
