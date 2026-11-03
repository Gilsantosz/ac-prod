# Checkpoint durável — unidade C, referências 6/7/8/10

Estado em 02/11/2026: **implementação e QA focal concluídas; fontes C congeladas; sem PR/commit/publicação desta unidade**. A coordenação prepara os gates finais do bloco 3. O [README consolidado](README.md) identifica as 11 referências e a situação da integração SQL.

## Identidade e escopo

- Repositório verificado: `Gilsantosz/ac-prod`, remote `https://github.com/Gilsantosz/ac-prod.git`.
- Checkout compartilhado de implementação: `/private/tmp/leoflow-people-capacity-references-20261102`.
- Branch: `codex/leoflow-people-capacity-references-20261102`; base `ed1aa38e06f9067a2127875a60645dc247aa3ba5`.
- Comparação antes: export de `git archive` em `/private/tmp/leoflow-block3-vacations-before-20261102`, com dependências já verificadas. O checkout congelado da release anterior não foi alterado.
- Originais duráveis: `/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/leoflow-reference-block3-20261102/reference-{6,7,8,10}.png`.
- Ownership C: layout/fluxos de férias e gerador, modal de revisão e Ausências somente layout/horas/origem. SQL e integração do painel manual pertencem ao root; helper produtivo e capacidade pertencem a B. A cuida da galeria e das referências administrativas.

## Arquivos próprios para retomar

| Grupo | Arquivos |
| --- | --- |
| Páginas | `src/pages/people/VacationPlanning.jsx`, `Absences.jsx`, `Absences.reference.test.jsx` |
| UI compartilhada opt-in | `src/components/people/PeopleVacationWorkflowEditor.jsx` e teste; `PeopleVacationDates.jsx`; `PeopleVacationAbono.jsx`; novo `PeopleVacationReferenceFilters.jsx`; `peopleVacationReferences.css` |
| Gerador e simulação | `src/components/people/PeopleVacationAutoPlanner.jsx` e teste; `peopleVacationPlanning.js`; `src/lib/peopleVacationAutoPlanner.js` e teste; novos `peopleVacationReferenceData.js` e teste; `peopleVacationPlanner.worker.js` |
| Harness somente sintético | `tests/e2e/block3-vacation-references-fixture.js`, `block3-vacation-references.spec.js` |
| Artefatos | `docs/design-block3/vacations/`, espelhado em `/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/leoflow-reference-block3-20261102/review/vacations/` |

Hashes de fontes próprias e dependências compartilhadas estão no [recibo C](vacations/receipt.json). O SHA-256 desse recibo no fechamento C é `56eb6662aef39396608941616b1694c903adc34062e7f6d5244b1b11c37e73b1`. O [manifesto C](vacations/manifest.json) teve 82 entradas verificadas, incluindo 52 PNGs. A adição deste checkpoint/README consolidado é documentação fora desse manifesto da unidade.

## Comportamento preservado

A página de férias mantém etapas, filtros, períodos anteriores, seleção, revisão, edição, cancelamento, compartilhamento e os editores originais. Ações secundárias ficam no menu da linha. O gerador é visível pelo disclosure e por `/ferias?tab=generator`, sem nova rota de aplicação.

O modal final é opt-in, com 680 px, overlay claro sem blur e rodapé Fechar/Continuar para confirmação. **Mais ações** recolhe compartilhamento, simulação, retorno ao planejamento, documentos e CLT, mantendo os mesmos handlers e campos. O abono fica fora do disclosure de documentos. Datas conservam inputs nativos ISO e picker, com texto visual civil; dias conserva o input numérico original e limites. Aprovação continua sendo preparação salva, seguida de confirmação explícita usando a nova revisão. O cadastro de férias oficial não é escrito por simulação ou abertura do modal.

Ausências conserva os fatos RH editáveis e links da origem manual. O cálculo em horas é opcional e depende da jornada. `?absence=<id>` resolve somente a lista autorizada/filtrada já carregada. Não existe fetch adicional por identidade estrangeira.

O Worker local só roda ao gerar, pode ser cancelado e tem limite de 45 segundos. Avalia até oito candidatas por pessoa após os critérios de cobertura/prazo; não promete ótimo global. Usa o helper puro de B com fontes reais quando completas e conserva a heurística anterior quando faltam jornadas/modelos/amostra. Não cria taxa por headcount nem soma unidades distintas. Mudança de conta/setor/geração/usuário/revisão/filtros/fonte ou base de metas invalida o resultado e encerra o Worker. Metas em consulta bloqueiam Generate; indisponibilidade permite apenas a comparação explicitamente identificada pelo modelo.

## Contrato compartilhado com B

`prepareVacationProductionImpact({data,filters,productionSource,historicalFrom,historicalTo,today})` e `evaluateVacationProductionImpact(prepared,{employee_id,employment_id,start_date,end_date,additionalVacations})` são somente leitura. A amostra usa histórico encerrado anterior à janela; `resourceRows` não se soma a `rows`.

O retorno inclui `complete`, `score`, `score_basis`, `rows`, `pending`, `model_loss_score`, `goal_exposure_score` e `goal_exposure_known`. `goal_deficit` exige meta comparável em todas as linhas; `model_loss` é perda proporcional pelo modelo, com meta/carga não comparável. **Todas as candidatas devem ser completas, ter score finito e a mesma base conhecida para `production_ranked: true`**. Bases diferentes/desconhecidas conservam a cobertura com motivo. Datas sem jornada só contam como repouso se confirmadas pelo calendário individual validado. Carga PCP não participa do score; meta coletiva da célula não é copiada para uma máquina.

A leitura de produção informada pela coordenação encontrou zero modelos/validados e zero jornadas recentes. Portanto, a situação real continua com produção pendente e orientação a configurar jornadas/modelos/referências. Os modelos, jornadas e valores das capturas são exclusivamente fixtures interceptadas; não foram gravados na produção.

## QA comprovada e descobertas corrigidas

| Execução | Resultado | Log |
| --- | --- | --- |
| Sete arquivos focais iniciais | 59/59 PASS, 16,99 s | `vacations/logs/unit-initial-59.log` |
| Após datas nativas | 30/30 PASS, 11,72 s | `vacations/logs/unit-native-dates-30.log` |
| Funcional depois | 5/5 PASS, 52,6 s | `vacations/logs/after-functional-five.log` |
| Paridade dos quatro contextos | 4/4 PASS, 48,3 s | `vacations/logs/after-parity-four.log` |
| Worker e mobile | 3/3 PASS, 34,0 s | `vacations/logs/after-worker-mobile-final.log` |
| Revisão mobile com clique normal | 2/2 PASS, 21,5 s | `vacations/logs/after-mobile-review-final.log` |
| Workflow14 + UI10 + motor18 | 42/42 PASS, 9,16 s | `vacations/logs/unit-final-refinements-42.log` |
| Ref8 final 1440/390 claro/escuro | 4/4 PASS, 25,5 s | `vacations/logs/after-approval-final-four.log` |
| UI final com base de metas | 11/11 PASS, 5,11 s | `vacations/logs/unit-goal-loading-final-11.log` |
| Worker homogêneo e misto | 2/2 PASS, 17,6 s | `vacations/logs/after-worker-bases-final-two.log` |

As execuções se sobrepõem; não somar os números como uma única suíte. Os quatro contextos antes também estão registrados no recibo C. Todos os cenários finais usam APIs interceptadas, sem erros de página ou gravações de negócio. Nenhum timeout foi ampliado nem asserção de negócio removida.

Correções de harness/paridade estão preservadas: seleção do DOM visível no mobile; eyebrow `aria-hidden` para conservar o título acessível; prioridade de CSS escopado; restauração dos seletores do modal; scroll real do AppLayout para registrar tabelas e ações. O caso Worker original encontrou bases legitimamente mistas porque a fixture compartilhada tinha metas em dias úteis e nenhuma em domingos. Esse caso permanece como E2E de fallback seguro. O caso homogêneo declara metas vazias e mantém as asserções de oito janelas, amostra observada 180 e três linhas físicas. A falha inicial e sua causa estão em `worker-mixed-basis-discovery.log`.

O ajuste final de metas foi motivado por revisão estática: era possível iniciar enquanto metas carregavam e manter resultado antigo após mudança de `goalContext`. Agora a consulta é aguardada e o fingerprint inclui a base/erro memoizados. O teste novo comprova bloqueio e invalidação sem alterar revisão de pessoas; UI11 e Worker2 passaram depois da correção.

## Processos, comandos e handoff

Último Vite próprio: sessão `65584`, PID `68513`, porta 4203; encerrado com Ctrl+C, exit 130. `lsof` confirmou a porta livre. Root e B foram avisados diretamente; não há testes, browser ou servidor C ativos. O QA usou cache absoluto em `/private/tmp`, HMR/watch desligados e um worker. Após a interrupção anterior, a sessão unitária foi retomada e seu exit 0 confirmado antes de iniciar outro processo; a inspeção de processos não encontrou QA órfã.

Configuração unitária temporária: `/private/tmp/leoflow-block3-vacations-vitest.mjs`, derivada da configuração do repo com root/cache absolutos e serialização. Launcher temporário: `/private/tmp/leoflow-block3-vacations-vite.mjs`. Não são artefatos de deploy ou credenciais. Os comandos exatos ficam no recibo; para reconstrução por outro ambiente, use as configurações oficiais do repo com o mesmo base path local `/ac-prod/` e as fixtures. No browser, `BLOCK3_REFERENCE_ONLY=approval` executa apenas os quatro contextos finais do modal; `--grep 'real calibrated model|candidate score bases'` seleciona os dois Worker finais.

Para retomar: verificar checkout/branch/diff; ler os recibos C, B e da integração root; consultar a coordenação antes de ocupar CPU/porta. Não repetir as suítes aprovadas sem mudança ou falha nova. Não editar fontes C congeladas, App/rotas, PeopleRecordEditor, helper B, SQL ou galeria por inferência de ownership. A galeria pode ser atualizada pelo owner A após evidência real, sem recriar imagens.

## Limite do checkpoint

A integração root tem [318 checks SQL locais e 80 unitários finais aprovados](integration-validation/receipt.json), com migration ainda não aplicada remotamente. A galeria cobre as 11 referências; a coordenação controla o fechamento dos rótulos finais da referência 1 e os gates globais. Commit, PR, CI remoto, aplicação de migration, merge, deploy e verificação de SHA servido são passos separados, ainda não declarados concluídos aqui. Nenhuma credencial real ou chave de serviço foi incorporada à documentação. Unidade C pronta para revisão e composição do commit pela coordenação.


## Atualização focal após CI da PR303

A fonte de filtros de férias recebeu correção de produto: Histórico e Em andamento usam fixedRange e agora mostram identificador estático em vez de datas editáveis ignoradas. Consulta e filtros de célula/turno/pessoa foram preservados. O arquivo completo PeopleWorkspaceUI.test.jsx passou20/20 em10,88s, com dois casos novos e setups dos disclosures existentes. A fonte desse fix está congelada; o recibo separado em [vacation-history-final](integration-validation/vacation-history-final/receipt.json) contém os novos hashes e o log. O recibo C original permanece como evidência da rodada anterior. B controla o browser completo; root revalidará lint/tipos/build antes da atualização única. Sem commit/push desta unidade.


## Correção focal de menus após o histórico

O full de B encontrou um defeito real de clique: os menus absolutos da tabela eram recortados pelos ancestrais. Férias agora usa DropdownMenu com portal e Ausências usa Popover de metadados, sem liberar overflow da página. Trigger fechado conserva o ícone/padding; os quatro corpos de handlers continuam byte a byte iguais ao head d7d1ad6. O contrato semântico e os hashes finais estão no [recibo dos menus](integration-validation/vacation-menus-final/receipt.json). Workspace21 + Absences4 passaram 25/25; browser desktop/mobile passou 2/2 com cliques normais e screenshots reais. Fonte congelada, servidor próprio encerrado e CPU entregue diretamente a B para o full 30. Root ainda revalidará lint/tipos/build; sem commit/push desta unidade.
