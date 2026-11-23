# Pessoas e capacidade como apoio à produção

## Problema confirmado
A operação de alocação usava a soma de vínculos por pessoa/turno como impedimento de salvamento, inclusive em cadastros coletivos. O aviso não identificava os vínculos existentes. A consulta de produção encontrou vínculos antigos de célula para pessoas da captura e formatos de turno diferentes (número e rótulo). Isso não comprova qual dos dez registros causou a transação recusada, mas reproduz as condições que a validação precisava tratar.

A tela também iniciava a análise detalhada por padrão. Havia dois temporizadores para recarregar o workspace, e a recuperação periódica invalidava famílias de produção, usuários e relatórios sem que um cadastro tivesse mudado.

## Regras conferidas e comportamento
| Situação | Comportamento |
|---|---|
| Pessoa/vínculo válido, sem jornada ou modelo | Permite alocar; não inventa horas. |
| Alocações simultâneas acima de 100% | Permite salvar com aviso. A prévia identifica os colaboradores e os vínculos visíveis; o servidor reavalia sob os bloqueios transacionais existentes. |
| Vínculo de célula e vínculo de máquina | São registros de planejamento distintos, exibidos na prévia; nenhum registro antigo é apagado ou encerrado automaticamente. |
| Turno 2 e 2º Turno | Mesma identidade para análise de sobreposição e apresentação. |
| Participação parcial | Pode informar de mais de 0 até 100% por vínculo; edição preserva o valor. |
| Revisão de vínculos | Lista paginada e pesquisável por nome/matrícula, com célula, recurso, turno, vigência, participação e edição. |
| Vínculos não simultâneos | Não somam como conflito. Último dia da vigência é inclusivo. |
| Duas células simultâneas para a mesma pessoa | Contagem única; projeção proporcional fica pendente quando não há alocação inequívoca. O filtro de célula não esconde esse conflito. |
| Turno dividido entre recursos/células | A participação parcial fica visível; a projeção por contagem de pessoas remete à análise por horas para não prometer disponibilidade integral. |
| Alocação posterior à edição do operador | Passa a orientar a equipe a partir da sua vigência. A leitura diária usa a equipe válida em cada dia. |
| Jornada com horários realmente sobrepostos | Mantém validação de integridade; não produz horas duplicadas. |
| Ausências e férias confirmadas | Continuam reduzindo disponibilidade; planejamentos seguem separados. |
| Ausência parcial sem jornada suficiente | Mantém previsão pendente. |
| Meta e capacidade | Meta não vira capacidade nominal nem taxa por pessoa. |
| Unidade física, máquina, célula e setor | Mantém separação por contexto e autorização. |
| Competências, modelos e calibração | Continuam condicionando a previsão, sem impedir alocação. |
| Registros e aprovações de férias | Regras de autorização, saldo, revisão e transição preservadas. |
| Falha/repetição de envio | Prazo de 20s, formulário preservado e repetição com a mesma chave idempotente. Uma resposta perdida não é tratada como certeza de falha. |
| Cadastro confirmado | Fecha ou mostra confirmação com aviso sem aguardar consultas secundárias. |

## Consultas e desempenho
- Quatro índices específicos: alocações por pessoa/turno normalizado/vigência; alocações por setor/vigência; membros por setor/pessoa; modelos por setor/vigência.
- Índices existentes de jornadas por setor/data e janelas por pessoa são preservados.
- A soma de intervalos usa eventos ordenados e só lê vínculos que sobrepõem o período, evitando a subconsulta de soma para cada borda.
- Recuperação periódica centralizada; não invalida produção, usuários, perfis, metas ou relatórios. Alterações confirmadas mantêm a invalidação dos consumidores necessários.
- O resumo reutiliza o cálculo já feito.
- A equipe diária só é reconstruída quando uma vigência, referência cadastral ou jornada muda. O resumo sem filtro de célula/turno reutiliza a equipe durante todo o período.
- Capacidade abre primeiro o apoio operacional. Análise detalhada é solicitada pelo usuário ou por um link de aba e permanece em Worker.
- Prévia de alocações usa apenas o snapshot autorizado já carregado; não gera chamadas por pessoa.
- Migração com lock_timeout de 3s e statement_timeout de 30s. Os índices são exclusivos das tabelas de Pessoas; nenhuma tabela de apontamentos é alterada.
- A publicação exige o marcador público desta migração. O pipeline não publica a interface enquanto o banco ainda aplicar a regra antiga de bloqueio; o marcador contém apenas metadados de versão/schema.
- A leitura simples de alocações inspecionada em produção já era pequena (44 linhas; execução observada de aproximadamente 0,12 ms). Os índices dão suporte aos filtros e ao crescimento; esse número não representa o carregamento completo da página nem comprova ganho futuro.

## Pesquisa utilizada
- [Microsoft: finite capacity planning](https://learn.microsoft.com/en-us/dynamics365/supply-chain/master-planning/planning-optimization/finite-capacity): limites de capacidade finita são configurados por plano e recurso. A aplicação ao LeoFlow é uma decisão de produto solicitada pelo usuário: planejamento de equipe permanece consultivo.
- [NN/g: heurísticas para aplicações complexas](https://www.nngroup.com/articles/usability-heuristics-complex-applications/): status visível, controle do usuário, mensagens explicativas e caminhos de recuperação.
- [web.dev: tarefas longas](https://web.dev/articles/optimize-long-tasks): cálculos demorados na thread principal prejudicam a interação; trabalho pesado deve ser separado.
- [PostgreSQL 17: índices multicoluna](https://www.postgresql.org/docs/17/indexes-multicolumn.html): índices devem acompanhar os predicados e a ordem das colunas consultadas, com uso criterioso.

## Validação e publicação
A suíte adicionada cobre planejamento sem jornada, normalização de turnos, frações, intervalos adjacentes, avisos em grupos, repetição idempotente, recursos inválidos, escopo, revisões, horários reais conflitantes, ACL, índices e rollback exato. Testes de interface verificam aviso antes e depois do salvamento, preservação de participação parcial, prevenção de reenvio após confirmação e falhas de transporte.

O workflow repete as verificações com dados sintéticos, incluindo PostgreSQL 17. A validação local passou em 483 testes de interface/domínio, 363 verificações no PostgreSQL 17.11 e 354 verificações no PGlite. Os 34 cenários distintos de navegador foram conferidos, incluindo computador/celular, confirmação com aviso, revisão de vínculos, calendário anual e troca de período. Lint, tipos e build passaram. A carga inicial ficou em 1.603.251 bytes, abaixo do limite do projeto de 1.700.000 bytes.

As verificações não gravaram dados de negócio nem aplicaram migração em produção. Não há ensaio de carga em produção nem garantia de tempo de resposta baseada nesses resultados. A migração e sua reversão preservam os registros existentes. Consulte a PR e os deployments para o estado de publicação.
