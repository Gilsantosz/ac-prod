# Recibo de validação — referências 1, 3 e 11

Repositório Gilsantosz/ac-prod; checkout `/private/tmp/leoflow-people-capacity-references-20261102`; branch `codex/leoflow-people-capacity-references-20261102`; base `ed1aa38e06f9067a2127875a60645dc247aa3ba5`. Trabalho local, sem commit, push, publicação ou mutação de negócio remoto. A fila de QA foi serial, com um worker por execução.

## Resultados

| Recorte | Resultado | Evidência |
| --- | --- | --- |
| Fontes de produção/recursos, impacto produtivo, decisões e seletor | 48/48 PASS, 11,17 s | `logs/leoflow-block3-capacity-focal.log` |
| Regressões de workspace, modelos, cálculos, cenários e responsividade | 130/131 na primeira rodada; somente a espera síncrona do título lazy de referências falhou | `logs/leoflow-block3-capacity-regressions.log` |
| Workspace após aguardar o título acessível correto | 18/18 PASS, 11,22 s | `logs/leoflow-block3-capacity-workspace-final.log` |
| Gráficos, carregamento, responsividade, motor de férias e novo score de déficit | 37/37 PASS, 14,83 s | `logs/leoflow-block3-capacity-refinement-unit.log` |
| Revalidação após tabela com 11 colunas: controles industriais, responsividade, carregamento, gráficos e helper | 54/54 PASS, 27,18 s | `logs/leoflow-block3-capacity-final-unit.log` |
| Capturas de antes com a mesma fixture final no checkout ed1aa38 | 5/5 PASS, 39,6 s | `logs/leoflow-block3-capacity-before-final.log` |
| Rodada funcional das três telas em 1440/390 claro/escuro e 1288 | 5/5 PASS, 1,1 min | `logs/leoflow-block3-capacity-density-final-browser.log` |
| Percursos legados afetados por títulos, regiões e ações | 5/5 PASS, 23,6 s | `logs/leoflow-block3-capacity-legacy-browser.log` |
| ESLint dos 20 arquivos de fonte/locators finais | PASS, zero erros e avisos | `logs/leoflow-block3-capacity-final-lint.log` |
| Refinamento semântico da referência 1: decisões, gráfico e agrupamento de fontes | 18/18 PASS, 10,18 s | `logs/leoflow-block3-capacity-reference1-semantics-final-unit.log` |
| Recaptura somente da referência 1 nos cinco contextos, com origem e editor autorizado | 5/5 PASS, 34,1 s | `logs/leoflow-block3-capacity-reference1-semantics-final-browser.log` |
| ESLint dos oito arquivos alterados pelo focal da referência 1 | PASS, zero erros e avisos | `logs/leoflow-block3-capacity-reference1-semantics-lint.log` |
| Coerência final entre três indicadores, rosca e três séries mensais, com origem pendente e meses cruzados | 20/20 PASS, 10,65 s | `logs/leoflow-block3-capacity-reference1-coherence-unit.log` |
| Recaptura final somente da referência 1 nos cinco contextos, exigindo os mesmos valores nas três áreas | 5/5 PASS, 38,4 s | `logs/leoflow-block3-capacity-reference1-coherence-browser.log` |
| ESLint dos sete arquivos do último focal | PASS, zero erros e avisos | `logs/leoflow-block3-capacity-reference1-coherence-lint.log` |

As reexecuções acima se sobrepõem; não representam uma soma de testes independentes em uma execução única. Os gates globais de SQL, unitários, tipos, lint/build e interatividade geral pertencem à coordenação e não são declarados concluídos por este recibo.

Os cinco percursos legados exercitam: gráficos e abertura da origem LSM; 80/60 horas, 600 previstos, meta coletiva 750 e diferença −150; preservação do formulário após recusa de gravação; mudança de período/célula/turno com consulta nova; e falha de metas sem perda da previsão técnica. Os seletores identificam colunas pelo cabeçalho e ações por seu papel e nome atuais. Os limites de tempo e as verificações de negócio foram preservados.

O teste final de referência valida as 11 colunas, escolha autorizada de máquina no editor existente com cancelamento, paginação até a linha do recurso, consulta histórica encerrada antes da janela de previsão, edição de datas, abertura direta de jornada e negativa de permissão. O caso de recurso inativo altera somente `active` na resposta sintética do diretório e exige a mesma previsão histórica positiva, com o aviso condicional e a identificação de inatividade. Todos os recibos de referência terminam com `writes: []`, `mutations: []` e `errors: []`.

## Conferência visual manual

- Referência 1: dois resumos horizontais, três gráficos imediatos, barras com cores distintas e série mensal empilhada. O quarto indicador é “realocações”, pendente com motivo e link autorizado; alocações iniciais não são contadas. Os três indicadores do período, a rosca e as três séries mensais usam o mesmo helper e contam registros: Confirmadas, Em análise e Indisponíveis. Na fixture, as três áreas apresentam respectivamente 1/1/0. Cada mês aplica os mesmos critérios ao seu trecho do período civil. Os disclosures explicam a origem, conservam as cinco situações detalhadas e seus links e preservam a série anterior por pessoas distintas. Um registro em mais de um mês aparece em cada interseção; os meses não são somados como total anual. O filtro de colaborador não se sobrepõe às ações em 1288/1440. O quadro de capacidade preserva sete colunas; data, turno, recurso e unidades reais aparecem como contexto secundário, sem somar dias ou unidades distintas.
- Referência 3: filtros de período/célula/turno, duas abas, quatro indicadores e os painéis paralelos de impacto diário e férias. As seções complementares permanecem recolhidas. Os valores vêm da fixture e mantêm a distinção entre férias confirmadas e planejamentos.
- Referência 11: título em uma linha no desktop, quatro indicadores, abas e seletor de cenário na mesma faixa, quadro de exatamente 11 colunas e os painéis de modelos/cenários logo abaixo. Recurso fica na Célula; distribuição fica na Meta vigente. No viewport 1288×750, o início dos dois painéis fica visível e o restante usa rolagem; em 1440×1000 ambos aparecem inteiros.
- Mobile 390, claro/escuro: filtros e ações fluem sem overflow da página, indicadores ficam em duas colunas e tabelas usam os cartões responsivos existentes. Temas escuros foram inspecionados para legibilidade dos números, rótulos e controles.

Diferenças concretas em relação às imagens fornecidas: o shell real da aplicação acrescenta cabeçalho e navegação lateral; registros numerosos exigem paginação; a confiança é qualitativa porque a base não define um percentual estatístico; tendências e cenários não são preenchidos sem dados. As capturas não foram editadas ou regeneradas. Não há alegação de igualdade por pixel.

## Limites do cálculo e integração

Jornadas e modelos validados são necessários à previsão. Amostra real não valida automaticamente um modelo pendente. Produção por recurso e agregado por célula são alternativas de comparação, sem dupla soma. Períodos observados são fechados e independentes da janela de cenário. Ausência de medição não é zero.

O helper usa `goal_deficit` somente com meta comparável em todas as linhas afetadas; nas demais bases completas usa `model_loss`, explicitamente rotulado. Carga PCP não participa do score. A máquina não herda uma meta coletiva da célula. O gerador avalia até oito candidatas pré-selecionadas pela cobertura e não promete ótimo global; exige uma única base de score conhecida e homogênea para ordenar por produção. As execuções do Worker integrado e seu caso misto pertencem à unidade de férias e devem ser anexados ao recibo daquela unidade.

O focal da referência 1 cobre limites civis exclusivos das ausências, ausência aberta que começa depois do período, pessoa/setor selecionados, desconhecido diferente de zero e solicitação com flag operacional que permanece em análise. O browser inicial desse focal identificou que o builder de origem removia `editor`; três casos falharam e a rodada foi interrompida. A correção acrescenta somente o editor literal autorizado depois da filtragem de contexto, sem ampliar a whitelist compartilhada. O teste passou a usar o builder real e os cinco casos de navegador confirmaram a abertura/cancelamento do mesmo formulário de alocação. Os limites de tempo e asserções foram preservados. Esses logs anteriores também foram mantidos.

A última revisão identificou que os indicadores originais usavam métricas de pessoas distintas das categorias da rosca: solicitadas não incluía rascunhos e “Quem está fora?” incluía férias. A apresentação opt-in passou a compartilhar um único agrupamento de registros entre resumo, rosca e cada mês. O teste usa duas férias confirmadas da mesma pessoa para impedir retorno acidental à contagem distinta de pessoas, verifica a mesma interseção nos meses cruzados e mantém desconhecido pendente. Os consumidores da apresentação anterior continuam com sua série original.

As quatro rodadas intermediárias estão preservadas fora do checkout, com destinos e hashes em `archived-iterations.json`. Os 15 PNGs anteriores a cada focal da referência 1 também permanecem em `ROOT/review-archive/capacity/parity-before-reference1-semantics` e `parity-before-reference1-coherence`. Os recibos das recapturas ficam em `refinements/reference-1/` e `refinements/reference-1-coherence/`; os recibos anteriores das três telas continuam preservados. O servidor foi reiniciado antes da rodada final para evitar o cache com watch desligado. Ao concluir o último focal, o Vite próprio (sessão 11519, PID 71533) foi encerrado com Ctrl+C, exit 130, e `lsof` confirmou a porta 4203 livre. Não há teste ou servidor desta unidade mantido em execução.
