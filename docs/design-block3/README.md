# LeoFlow — bloco 3: pessoas, férias, ausências e capacidade

Implementação local das 11 referências do usuário no repositório **Gilsantosz/ac-prod**, checkout `/private/tmp/leoflow-people-capacity-references-20261102`, branch `codex/leoflow-people-capacity-references-20261102`, base `ed1aa38e06f9067a2127875a60645dc247aa3ba5`. Checkpoint documental de 02/11/2026. Esta documentação não declara PR, merge, migration remota, deploy ou SHA servido concluídos.

A [galeria de comparação](index.html) reúne as referências originais e as capturas antes/depois. O [manifesto da galeria](gallery-manifest.json) registra os arquivos e hashes; os 44 contextos principais correspondem às 11 referências em 1440/390, claro/escuro. Administração também possui 1024 claro; capacidade possui o viewport original de 1288. Capturas de scroll, ações e Worker são evidências complementares, identificadas separadamente. A referência 1 foi recapturada após unificar os critérios dos indicadores, rosca e série mensal; os recibos de coerência e os originais anteriores permanecem rastreáveis.

## Referências e caminhos visíveis

As páginas usam a navegação existente, o contexto de conta/setor e os guards do servidor. Parâmetros de URL escolhem uma visão ou intenção de editor; não concedem permissão. As definições estão em `src/config/appRoutes.js` e `src/App.jsx`.

| Ref. | Tela | Rota/entrada visível | Fonte principal |
| --- | --- | --- | --- |
| 1 | Pessoas e capacidade — análise | Pessoas e capacidade → Visão geral de pessoas → **Análise detalhada**, `/pessoas-capacidade?view=analysis` | `src/pages/people/PeopleOverview.jsx`, `PeopleDecisionDashboard.jsx`, `PeopleProductionEvidence.jsx` |
| 2 | Usuários | Administração → **Usuários**, `/usuarios`; abas Contas/Escopos | `src/pages/Users.jsx`, `src/components/users/UserList.jsx` |
| 3 | Controle da equipe | Pessoas e capacidade → **Visão geral de pessoas**, `/pessoas-capacidade`; abas Resumo da equipe/Colaboradores | `src/components/people/PeopleControlOverview.jsx`, `PeopleControlImpact.jsx` |
| 4 | Setores | Administração → **Setores**, `/setores`; Cards/Lista | `src/pages/Sectors.jsx` |
| 5 | Células, máquinas e metas | Administração → **Células, máquinas e metas**, `/celulas-metas` | `src/pages/CellsAndGoals.jsx`, `src/components/cells/CellsCatalogReference.jsx` |
| 6 | Férias e planejamento | Pessoas e capacidade → **Férias e planejamento**, `/ferias` | `src/pages/people/VacationPlanning.jsx` |
| 7 | Ausências | Pessoas e capacidade → **Ausências**, `/ausencias`; `?absence=<id>` destaca apenas registro já autorizado no recorte | `src/pages/people/Absences.jsx` |
| 8 | Planejar e aprovar férias | Na linha de férias, **Aprovar e lançar**; demais ações no menu da linha | `src/components/people/PeopleVacationWorkflowEditor.jsx` |
| 9 | Referências de pessoas | Em Visão geral/Análise, **Referências e configurações**, `/pessoas-capacidade?tab=references` | `src/components/people/PeopleConfiguration.jsx`, `PeopleReferences.jsx` |
| 10 | Gerador de férias | Em Férias, disclosure **Gerador automático de férias** → **Abrir visão do gerador**, `/ferias?tab=generator` | `src/components/people/PeopleVacationAutoPlanner.jsx` |
| 11 | Capacidade — horas, modelos e cenários | Pessoas e capacidade → **Capacidade e cobertura**, `/capacidade-pessoas`; `tab=coverage\|models\|scenarios\|industrial` | `src/pages/people/PeopleCapacity.jsx`, `PeopleRecordEditor.jsx` |

O grupo de pessoas conserva `view_people_capacity` e os guards legados aplicáveis. Edição depende das permissões retornadas no workspace, como `manage_hr_records`, `manage_schedules`, `manage_vacations` e aprovação específica. Usuários, células e setores preservam seus guards administrativos. Operadores continuam em `/operadores`, no menu próprio; esta base não move esse cadastro para Usuários. Calendário de pessoas permanece em `/calendario-pessoas` e relatórios em `/resumo-diario` e `/relatorio-producao-manual`, visíveis em Gestão.

Os links de configuração abrem formulários existentes, autorizados e operantes: `/capacidade-pessoas?tab=coverage&editor=schedule|allocation|capacity_model|scenario` e `/pessoas-capacidade?view=analysis&editor=employee|employment`. A área de referências oferece essas ações conforme o perfil. Fechar remove a intenção do URL; somente salvar executa o comando existente. Filtros de período/célula/turno/setor acompanham os links quando aplicável.

## Ausências e relatório manual: integração sem ciclo de gravação

O contrato conserva duas origens canônicas, com projeções de leitura entre as telas:

| Origem | Registro canônico e exposição | Gravação e proveniência |
| --- | --- | --- |
| Ausência informada no relatório manual | Fato em `private.manual_daily_report_absences`; `private.manual_report_people_absences` o projeta no workspace de pessoas com `source: manual_daily_report` | Só o salvar/atualizar explícito do relatório grava. O ID e a revisão existentes acompanham a ocorrência; o link preserva a data de edição/origem. Não cria outra linha em `public.hr_absences`. |
| Ausência cadastrada em RH | `public.hr_absences`; nova projeção privada `private.manual_report_registered_absences` associa a ocorrência às jornadas individuais reais do dia produtivo | Leitura como `registered_absences`, com `source: hr_absence`, `type: ausencia`, `temporal_basis: registered_schedule` e `source_refs: [{id, revision}]`. Salvar a referência no documento não a reinsere no ledger manual nem cria outra ocorrência RH. |

```mermaid
flowchart LR
  M[Relatório manual em edição] -->|Salvar explícito| R[manual_daily_report_v1]
  R -->|Fatos manuais| F[Ledger manual canônico]
  F -->|Projeção de leitura| W[Workspace de pessoas / Ausências]
  H[Cadastro RH autorizado] -->|Comando RH com revisão| A[hr_absences]
  A -->|Jornada real e escopo| P[registered_absences]
  P -->|Novo rascunho ou Atualizar explícito| M
  R -->|Preservar referência auditada| S[Snapshot salvo do relatório]
```

A projeção RH agrupa por pessoa/célula/turno e conserva todas as referências sobrepostas. O ID estável `hr/<hash>` usa IDs de setor, pessoa e célula, além de data produtiva e turno; renomear a célula não cria outra ocorrência. Turnos que atravessam meia-noite seguem `work_date` e a interseção real dos intervalos, sem duplicar a mesma cobertura no dia seguinte. Sem jornada ou contexto suficiente, a resposta informa pendência; não presume horas nem turno a partir do cadastro de operador.

Um relatório novo recebe as referências ao hidratar o rascunho. Em relatório já salvo, `hydrateDailyReport` devolve o documento histórico sem substituí-lo pela origem atual. **Atualizar ausências cadastradas** e a escolha explícita de célula atualizam somente o rascunho selecionado, preservando fatos manuais e outras células. Salvar continua sendo uma ação separada. A interface informa alterações da origem sem modificar silenciosamente a revisão salva.

O servidor aceita uma referência nova/atualizada apenas se corresponder exatamente à projeção corrente; uma cópia histórica intacta já salva continua histórica, inclusive após cancelamento da origem. IDs/revisões adulterados e duplicidade entre fato manual e referência RH da mesma pessoa/turno são recusados. Retirar uma referência do relatório não cancela a ausência RH; a remoção de fato manual mantém o fluxo revisionado existente. Não há exclusão física automática ou job de espelhamento bidirecional.

A leitura exige o setor atual, acesso ao relatório, capacidade/RH aplicável, vínculo/supervisão e célula autorizada. Ter acesso ao relatório não concede acesso a RH: `available: false` mantém as referências salvas e não representa zero autoritativo. A projeção utiliza apenas `confirmed|closed`, pessoa ativa e jornadas elegíveis. Categoria médica, documentos e justificativa privada não são copiados; a referência usa o tipo operacional genérico **Ausência**. `/ausencias?absence=<id>` resolve somente o dataset já autorizado/filtrado, sem busca adicional por ID fora do escopo.

A nova migration é [`20261102221638_manual_report_registered_absences.sql`](../../supabase/migrations/20261102221638_manual_report_registered_absences.sql), com [rollback correspondente](../../supabase/rollbacks/20261102221638_manual_report_registered_absences.sql). Ela mantém o RPC público existente e protege a função privada por origem exata, owner, ACL e `search_path`; a função auxiliar não é executável diretamente por `anon`, `authenticated` ou `service_role`. O rollback recusa deixar snapshots auditados sem suporte e exige reconciliação quando referências já foram salvas.

SHA-256 da migration validada: `896a7db0ad8e148651dfa0e422f24bf6277aafa1d36d33d9b6c4c01198889320`. A coordenação confirmou por leitura que a produção ainda está no baseline `8c5c87549b228c87cc80807066697c6d`, com owner/ACL/search path esperados. **A migration ainda não foi aplicada remotamente neste checkpoint**; o preflight deve ser repetido antes da aplicação.

## Capacidade e gerador: limites demonstráveis

No levantamento somente leitura informado pela coordenação em 02/11/2026, a produção possuía **0 modelos de capacidade**, **0 modelos validados**, **0 jornadas nos últimos 60 dias** e **0 ausências RH confirmed/closed**; havia 104 apontamentos de produção nesse período, 27 com máquina. Essas contagens são um retrato informado pela coordenação, não uma nova consulta desta documentação nem registros inseridos pelo harness. A existência de apontamentos não comprova calibração de um modelo ou jornada válida.

Nesse estado, a previsão produtiva permanece pendente e o gerador conserva a heurística existente de cobertura de pessoas. Os links de jornada, modelo e referências orientam o preenchimento da base real. Não foram criadas taxas, jornadas, ausências, modelos ou metas de produção para preencher a interface.

Quando há base suficiente, o helper puro `peopleVacationProductionImpact` usa jornadas e modelos validados; o histórico encerrado corrobora a amostra no mesmo setor, célula, turno, recurso e unidade. `production.resourceRows` é separado de `production.rows`: agregado da célula e recurso são alternativas, sem dupla soma. A máquina não herda automaticamente uma meta coletiva. O status atual de máquina inativa é informado sem zerar retroativamente a previsão histórica. Lacuna de jornada só é tratada como repouso se o calendário individual validado o confirmar.

O gerador trabalha em Worker local cancelável, com limite de 45 segundos, janela de até 366 dias, férias de 1 a 61 dias e até oito candidatas pré-selecionadas por cobertura por colaborador. Não promete ótimo global. `goal_deficit` prioriza aumento do déficit quando todas as linhas têm meta comparável; `model_loss` compara perda proporcional do modelo e identifica meta/carga não comparável. Bases mistas/desconhecidas mantêm cobertura com motivo explícito. Carga PCP não entra nesse score; unidades físicas e etapas seriais não são somadas. Metas em consulta bloqueiam a geração e mudanças da base de metas invalidam/cancelam o resultado anterior. Metas indisponíveis ainda permitem comparação pelo modelo, com o rótulo correspondente.

A proposta não altera jornada, férias, modelo, ledger ou PCP oficiais. **Revisar** abre um planejamento ainda não salvo. A aprovação mantém preparação salva e confirmação explícita com a revisão recebida. O modal compacto conserva documentos, compartilhamento, simulação, abono e correção justificada de férias lançadas.

## Fontes do produto, leituras e fixtures

| Categoria | Arquivos e função |
| --- | --- |
| UI e handlers existentes | `src/pages/{Users,Sectors,CellsAndGoals}.jsx`; `src/pages/people/{PeopleOverview,PeopleCapacity,VacationPlanning,Absences}.jsx`; `src/components/people/PeopleRecordEditor.jsx` e `PeopleVacationWorkflowEditor.jsx`. Os comandos reais e guards continuam nos serviços/RPCs existentes. |
| Cálculo/leitura sem persistência | `src/lib/peopleVacationProductionImpact.js`, `peopleVacationReferenceData.js`, `peopleVacationAutoPlanner.js`, `peopleVacationPlanner.worker.js`; `src/lib/peopleDashboardSources.js`; `src/hooks/usePeopleCapacityResources.js`. Cópias e projeções não aprovam nem gravam o negócio. |
| Integração de relatório | `src/components/daily/ManualDailyReportPanel.jsx`; `src/lib/manualReportRegisteredAbsences.js`; modelo compartilhado `supabase/functions/_shared/productionReports/manualDailyReport.js`; migration/rollback acima. A projeção manual→pessoas preexistente está em `20261024234826_manual_report_people_absences.sql`. |
| Fixtures/harness de browser | `tests/e2e/people-admin-design-fixture.js`, `people-capacity-reference-fixture.js`, `block3-vacation-references-fixture.js` e seus specs. Identidades, valores, modelos, jornadas e metas são sintéticos; Supabase é interceptado. Mutações exercitadas pela administração são simuladas localmente e têm payload validado. |
| Integração SQL local | `tests/manual-report-registered-absences/database.mjs` reutiliza o ambiente sintético nativo de RH/supervisão/operacional. Não aponta para o banco de produção. |
| Artefatos de revisão | `references/`, `admin-references/`, `capacity/`, `vacations/`, galeria e recibos. Imagens originais não são editadas; resultados de tentativas anteriores permanecem identificados. Nenhuma fixture é seed de produção. |

O conjunto de documentação e evidência não contém credenciais reais. Configurações temporárias e caches locais de QA usam `/private/tmp`; os testes foram serializados com um worker. Os servidores próprios foram encerrados, sem matar processos de outro responsável.

## Evidências e gates

As execuções abaixo se sobrepõem. Não devem ser somadas como uma suíte única.

| Recorte | Resultado local registrado | Fonte |
| --- | --- | --- |
| Administração — refs 2/4/5/9 | Focais e lint do owner; 5 E2E funcionais, 5 contextos visuais e 5 contextos do refinamento das refs 4 e 5 PASS | [Recibo A](admin-references/receipt.json), [documentação](admin-references/README.md) |
| Pessoas/capacidade — refs 1/3/11 | Focais 48/48, refinamento 37/37, revalidação 54/54; final visual 5/5; legado 5/5; lint 20 arquivos PASS | [Recibo B](capacity/receipt.json), [validação](capacity/validation.md) |
| Férias/ausências — refs 6/7/8/10 | 59 focais iniciais; 42 após refinamento; UI final 11/11; modal final 4/4; Worker homogêneo/misto 2/2 PASS | [Recibo C](vacations/receipt.json), [manifesto](vacations/manifest.json), [checkpoint C](checkpoint-vacations.md) |
| Integração SQL nativa | **318 checks PASS**: 40 registered absences + 148 RH + 51 supervisores + 41 operacional + 38 source/operator | [Recibo root](integration-validation/receipt.json), [log SQL](integration-validation/database-final.log) |
| Focais finais de integração/UI | **80/80 PASS**, 7 arquivos | [Log root](integration-validation/root-focal-final.log) |

O workflow [`people-capacity-ci.yml`](../../.github/workflows/people-capacity-ci.yml) cobre domínio, permissões, PostgreSQL, UI, browser e build dos arquivos de pessoas; [`mobile-consultation-manual-reports-ci.yml`](../../.github/workflows/mobile-consultation-manual-reports-ci.yml) também inclui a integração registrada de ausências. Os comandos oficiais globais são `npm run lint`, `npm run typecheck`, `npm run test:unit`, `npm run test:e2e` e `npm run build`. Os recibos de cada owner preservam os comandos focais e os recortes efetivamente executados. Este documento foi preparado sem repetir QA pesada ou consultar serviços remotos.

Gates ainda pertencentes à coordenação neste checkpoint:

1. Concluído: referência 1 com critérios unificados; 20/20 unitários, cinco contextos de navegador e galeria sincronizada.
2. Concluído sobre a fonte final: lint, tipos, build/PWA e orçamento da abertura PASS; navegação/interatividade geral 6/6 PASS. Logs e recibo em integration-validation/. Nenhuma gravação real foi executada.
3. Revisar o diff final, fontes/fixtures e manifesto; então criar o commit e a PR autorizados. Nenhum número de PR ou SHA novo é presumido aqui.
4. Aguardar CI da fonte exata. Resultados locais não declaram checks remotos concluídos.
5. Antes de aplicar a migration, repetir o preflight de origem/owner/ACL/search path e seguir a estratégia de rollback com reconciliação. Aplicação e pós-verificação remotas ainda não ocorreram.
6. Após merge/publicação autorizados, verificar artefato servido e `build-info.json` contra o SHA de merge. A preparação local não demonstra publicação.

As unidades estão prontas para revisão e composição do commit pela coordenação. Esta documentação preserva explicitamente os gates de release que ainda faltam.

## Fechamento das regressões do release

Os refinamentos posteriores ao head d7d1ad6 corrigem filtros ignorados no histórico, recorte dos menus de férias/ausências e restauração do atalho Hoje. Preservam permissões e handlers. Foram aprovados 25 unitários de férias/ausências, 12 de usuários, dois browsers de portal, um caso de isolamento e seis percursos afetados de pessoas. São recortes sobrepostos, sem soma geral. A suíte completa permanece obrigatória no CI da fonte final. As provas incrementais estão em integration-validation/.
