# Preservação funcional das telas de operação

Base comparada: `54676129fea396a8c372e8d76e7ebcaa16617179`, repositório `Gilsantosz/ac-prod`, branch `codex/leoflow-design-refresh-20261102`. Comparação por código real e testes locais; números sintéticos aparecem apenas nas fixtures de teste. Serviços, SQL, RLS e contratos de gravação não foram modificados nesta frente.

## Reposição MES

| Controle/fluxo anterior | Local e comportamento após o design | Situação |
| --- | --- | --- |
| Exportar XLSX/CSV | Menu Exportar do cabeçalho, mesmo `loadReplacementReport` | Preservado |
| PDF lista visível/selecionadas, etiquetas, histórico e modelo admin | Menu PDF/Etiquetas do cabeçalho, mesmos callbacks e permissão | Preservado |
| Abrir posto e gerenciar acessos admin | Card Posto de reposição, ações explicitamente visíveis | Preservado |
| Ajuda Login/Célula/Fila | Como funciona expansível no mesmo card | Preservado |
| Seis KPIs e erro/recuperação | Painel Visão geral com cartões horizontais; zero só vem da consulta confirmada | Preservado |
| Tempo médio | Usa `avgHours` confirmado e agora mostra minutos quando houver fração | Adicionado |
| Fila ativa / Histórico e concluídas | Abas com totais integrais existentes e paginação servidor | Preservado |
| Modo de pesquisa + termo + status + prioridade + prazo | Barra de filtros alinhada, mesmas chaves/argumentos da RPC | Preservado |
| Atrasadas por seletor e atalho do KPI | Mantidos; novo checkbox Somente atrasadas usa o mesmo estado `deadlineFilter` | Adicionado |
| Selecionar todos os visíveis / linha | Mantidos; nomes separam Desmarcar todos de Limpar seleção | Preservado |
| PDF/etiquetas da seleção | Barra persistente; desabilitados sem seleção elegível | Preservado e ampliado |
| Histórico de impressão e limpar seleção | Agora também explícitos na barra; limpar seleção não muda filtro | Adicionado |
| Analisar/detalhes inline e ações do menu | Mesma expansão e `ReplacementPieceDetails`; mesmos callbacks de aprovação, relatório, Kanban, histórico, conclusão forçada e cancelamento auditado | Preservado |
| Liberar para produção | Mantido no menu e adicionado como botão visível para ordem aprovada e usuário autorizado | Adicionado |
| Cancelar com justificativa e confirmação | Mesmo AlertDialog, Textarea, estado e `cancelReplacement` | Preservado |

## Posto de reposição

| Controle/fluxo anterior | Local e comportamento após o design | Situação |
| --- | --- | --- |
| Login de reposição, célula/máquina autorizadas e registro de contexto | Mesmos `FreshReplacementStation`, gate, `ContextSelector` e `setContext` | Preservado |
| Gestão / trocar operador | Mesmos botões no topo; mesmos navigate/logout | Preservado |
| Operador/matrícula/célula/máquina/online | Chips do cabeçalho, dados da sessão original | Preservado |
| Três instruções produtivas | Faixa abaixo do cabeçalho com ícones pastel | Preservado |
| Seis KPIs, fila local, realtime | Mantidos; realtime agora distingue offline/erro de conexão de conectando | Preservado e ampliado |
| Scanner da etiqueta substituta | Mesmo evento `REPLACEMENT_STAGE`, temporizador 220ms, Enter, limpeza, fila IndexedDB e processamento; label explícito | Preservado |
| Offline / falha / reconciliação / reprocessar erros | Mesmos `useCollectionQueue`, `enqueue`, `processNow`, `flush`, `retryQueueErrors` e manutenção da sessão com fila não sincronizada | Preservado |
| Atualizar fila manual, broadcast e segurança 60s | Mesmos callbacks e cancelamento de requisição fora do escopo | Preservado |
| Resultado, reason/status e etapa esperada | Mesmo conteúdo, agora com `role=status` | Preservado |
| Disponíveis / Solicitadas / A caminho / Últimas baixas | Mesmos quatro grupos e seleção; contagem de página mantida quando não há paginação servidor | Preservado |
| Pesquisa autorizada e paginação de solicitações | Mesma busca servidor, debounce, offset, limite e tratamento de resposta fora do filtro | Preservado |
| Ficha técnica, desenho, códigos, rota, motivo e original | Mesmo componente de detalhes, em painel lateral com seleção real; dimensões também aparecem na lista | Preservado e ampliado |
| Imprimir etiqueta da peça | Mesmo `ReplacementLabelPreviewModal`, acionado pelo painel técnico | Preservado |

## Coleta e modo foco: controles

| Controle/fluxo anterior | Local e comportamento após o design | Situação |
| --- | --- | --- |
| Trocar operador/equipe | `CollectionPage` e `Entry` mantêm seus botões e logout oficiais; o foco fecha para retornar a esses controles | Preservado |
| Banner de equipe | Mesmo `CollectionTeamBanner`, na coleta e no foco | Preservado |
| Célula/máquina fixas, turno e operador | Mesmos selects/locks e contexto confirmado; cabeçalho do foco agora mostra todos inclusive em viewport pequeno | Preservado e ampliado |
| Scanner físico, câmera, código individual, volume | Mesmo estado `mode`, quatro radios; controles operacionais separados do radiogroup | Preservado |
| Scanner 8 dígitos, câmera, confirmação individual | Mesmos `ProductionTagInput`, `MobileCameraScanner`, parse/validação, captura antecipada e confirmação obrigatória manual | Preservado |
| Registrar parada no topo do foco | Mesmo `onOpenDowntime` | Preservado |
| Registrar parada dentro do scanner | Mesmo `onOpenDowntime`, mantido como segundo acesso | Preservado |
| Bloqueio de coleta por parada e encerrar parada | Mesmos activeDowntime, ActiveDowntimeBanner e callbacks refresh | Preservado |
| Modo Foco, Sair Tela Cheia e Escape | Mesmo portal body, fullscreen nativo/fallback, bloqueio de scroll, restauração de camada e proteção Escape quando há modal aberto | Preservado |
| Histórico, seleção de peça, rastreabilidade, ocorrência e reprovação | Mesmo CollectionRecentReadsPanel e todos callbacks; modais/drawers permanecem portais próprios acima do foco | Preservado |
| Baixa por volume | Mesmo elemento, clone com `idPrefix=focus-volume` e contrato; sem gravação automática nova | Preservado |
| Feedback terminal, códigos, lotes e cliente | Mesma apresentação da máquina de estados, com o `displayFeedback` já alinhado ao contexto corrente também no foco | Preservado |
| Lote geral/pedido/atendimento | Mesmo CollectionLotBanner e dados, agora superfície clara/escura do workspace | Preservado |
| KPIs do lote e do turno | Mesmos oito indicadores no foco, reposicionados abaixo de scanner/histórico; na tela normal, seis + quatro | Preservado |
| Produzido do turno | Página passa explicitamente aprovadas + reprovadas; dados ainda não confirmados no foco exibem — | Ampliado |
| Fila local e offline | Mesmos controles de fila da página, captura local e mensagens; novo indicador online/offline no cabeçalho do foco | Preservado e ampliado |
| Atualizar histórico e filtros de período/turno/máquina/operador/status | Todos seguem no componente real, incluindo carregar mais e reconciliação compartilhada | Preservado |
| Suspensão de scanner enquanto qualquer modal/foco está aberto | `modalOpen` mantido no scanner normal e no foco; dependência explícita do memo normal | Preservado |
| RFID readiness e observação de HTTPS | Permanecem ao final da página normal | Preservado |

## Coleta e modo foco: contrato completo de props

Todos os props anteriores de `CollectionFullscreenKiosk` foram conservados: `open`, `onClose`, `cellId`, `cellName`, `machine`, `shift`, `operator`, `operatorId`, `team`, `mode`, `setMode`, `handleRead`, `feedback`, `cellStats`, `currentGeneralLot`, `currentClientLotCode`, `currentCustomerName`, `currentClientLotProgress`, `activeDowntime`, `refetchActiveDowntime`, `refreshData`, `onOpenDowntime`, `selectedPiece`, `onSelectPiece`, `handleOpenRejectModal`, `handleOpenReadingOccurrence`, `handleOpenTraceabilityDrawer`, `refreshReadsSignal`, `contextReady`, `contextMessage`, `realtimeEnabled`, `periodicReconciliationEnabled`, `localResultGenerationRef`, `modalOpen`, `volumeEntry`. Foi acrescentado somente `online`, para refletir o estado real observado pela página.

Análise AST reprodutível registrada em `operations-contract-preservation.json`: **35 props anteriores preservados**, somente `online` adicionado, **10 bindings de ações preservados** e **3 efeitos useEffect byte a byte idênticos**.

A redução de linhas no componente vem da substituição do mapa de oito objetos de cores por classes do tema e da simplificação de wrappers/cabeçalhos. Os oito indicadores e quatro modos de captura continuam renderizados.

## Detalhes preservados byte a byte

Os seguintes arquivos foram comparados com HEAD/base, sem diferenças, antes da entrega desta frente:

| Arquivo | SHA-256 |
| --- | --- |
| `src/components/replacement/ReplacementPieceDetails.jsx` | `a19a13c1fbf6d486d80044b937ffe16f98c7c112e9e9ff92fe324c949fb6d3ee` |
| `src/components/replacement/ReplacementApproveModal.jsx` | `93287f505b35b962c4fc2b33e0ea9d94035b13dd2f3ecbfedcdde05003253be4` |
| `src/components/replacement/ReplacementLabelPreviewModal.jsx` | `8c79913ca84b6cca4d60c69d559215cbc443e061fda993efbb360bb173e04e24` |
| `src/components/replacement/ReplacementBatchPrintModal.jsx` | `737293fd4f76f01083e0e336226b7b6e3d6c63756939838fa1b6864e7165d164` |
| `src/components/replacement/ReplacementHistoryModal.jsx` | `65a20e1be7562e24d2094c0532ffcedcca9d85fc8b2153e1515aada73ac3edee` |
| `src/components/replacement/ReplacementForceCompleteModal.jsx` | `2fd51f303d620c183bc362ff2d532ed4ed272aa1247cd61f121ab79786f33aac` |
| `src/components/collection/CollectionPieceDetailPanel.jsx` | `dfeb96fb9a911760494ed90f4d44513e149ed8f3ca6fddcbce8e61953d9f5c11` |
| `src/components/collection/CollectionPieceTraceabilityDrawer.jsx` | `f588b70d23119ac97492a8ca042c57bdbfede4d05098cdf7fd84e74b103aaf6d` |
| `src/components/collection/CollectionRejectPieceModal.jsx` | `29a8a514520206d7146747be450ed3566c67eef1f22ae0091544ee9bdbec72ea` |
| `src/components/collection/DowntimeDialog.jsx` | `59b966be67dc6580fda8f814f21440c992bf0a7c614017b2ce74ec8ebca1c0b6` |

## Validação

- ESLint focado: aprovado.
- Suite inicial de nove arquivos: 71/72; a diferença era o total do badge em fallback sem paginação, corrigida para manter a semântica anterior. Reexecução dos dois arquivos envolvidos: 14/14 aprovados.
- Testes de novas ações: checkbox e prazo sincronizados, limpar seleção sem mexer no filtro, minutos no tempo médio e liberação direta autorizada: 12/12 testes dos dois arquivos aprovados.
- Suite final de nove arquivos: **75/75 testes aprovados**. Histórico/foco após ajuste dos filtros e seleção acessível: **20/20 aprovados**.
- Smoke real `node scripts/focus-mode-smoke.mjs`: **8/8 cenários aprovados** em 390 e 1280 px, claro/escuro, fullscreen nativo e negado. Parada, histórico, ocorrência, cancelamento de reprovação, volume, Escape e restauração das camadas confirmados. Fixtures isoladas, todas as requisições externas bloqueadas. Evidência: `artifacts/focus-mode/fixed/results.json`; capturas no mesmo diretório.
- Seleção por código agora oferece botão acessível por teclado; descrição da peça foi adicionada à leitura recente, mantendo todos os metadados e ações anteriores.
