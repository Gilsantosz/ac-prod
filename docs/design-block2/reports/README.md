# Relatórios — referências 5 e 6

Checkout: `Gilsantosz/ac-prod`, branch `codex/leoflow-reference-block2-20261102`, base `3e937a1df6af0911a84b9aa338266601b86ce9d8`.

## Composição

- Referência 5: página visível `/relatorio-producao-manual`, cabeçalho com data/turno/supervisor/seção; matriz com três turnos, unidades físicas, totais, metas e atingimento; embalagem; absenteísmo; lotes ATR; observações; salvar e gerar. O editor anterior continua disponível em `/resumo-diario?manual=1`.
- Referência 6: relatório salvo em `/resumo-diario?report=…&sector=…`, contexto/revisão/instante preservado; quatro indicadores; matriz compacta dos turnos salvos; paradas; PDF/XLSX; mensagem/gráfico/recibo do Telegram.
- CSS novo `src/components/daily/reportBlock2.css` está restrito aos relatórios manual e salvo.

## Dados e comportamento preservados

Nenhum serviço, RPC, SQL ou fluxo de entrega foi alterado. O painel reutiliza `manual_daily_report_v1`, validação, revisão esperada, ID idempotente, merge limitado de turnos distintos, rascunho local, recuperação de conflito, permissões do snapshot e dados de pessoas/metas. Todos os itens e máquinas continuam acessíveis; vínculos de célula ficam em um disclosure compacto por linha. O ATR apresenta uma tabela de campos informados; o texto histórico continua editável e campos não informados ficam como —. A lista principal de ausências mostra pessoa/célula/tipo/turno/justificativa; cadastro e edição de afastamento ficam nos complementos. As metas de célula não são atribuídas arbitrariamente a máquinas: a meta na linha só aparece quando a mesma célula/unidade tem uma única linha de produção.

A importação usa o caminho existente de prévia editável e `onApply`. Imagem/texto passam por revisão e preenchimento; somente **Salvar / atualizar relatório** grava. Reimportar substitui o item/turno selecionado, preservando outros turnos, observações e ocorrências. Uma imagem de outra data permanece para revisão e não troca/grava o rascunho aberto. O OCR continua local, sob demanda, cancelável e com seus limites existentes.

O relatório salvo renderiza apenas `report_snapshot`: abrir, focar a janela, trocar a unidade e exportar não atualizam a revisão salva. **Ver dados atualizados deste período** é a ação explícita para abrir a visão atual. As unidades não são somadas ou convertidas entre si. Não há deltas inventados. O snapshot real não contém a taxonomia dos motivos de paradas; o quadro apresenta as paradas por célula e informa essa ausência. Nomes de confirmador só aparecem se preservados no snapshot. Sucesso de entrega exige status `sent`, partes aceitas e identificadores; ausência, falha ou incerteza continuam explícitas. Mensagem e imagem são as partes preservadas, não recriações do dado atual.

## Evidência

`before/` foi servido de um `git archive HEAD` isolado em `/private/tmp/leoflow-reports-baseline-20261102`, com alias `@` apontando para a cópia base. `after/` usa o checkout compartilhado e a nova rota. Cenário sintético equivalente, com os mesmos totais, unidades, pessoas e lotes, com três turnos, seis linhas em unidades reais, embalagem, ausências, ATR e Telegram aceito. A soma do exemplo salvo é 1.810 peças e a meta é 2.450: mantivemos números coerentes em vez de reproduzir totais inconsistentes da imagem de referência.

Capturas em 1440×1000 e 390×844, claro e escuro. No celular há capturas adicionais da embalagem, ausências, rodapé, prévia e Telegram. Tabelas grandes têm rolagem interna; o documento não excede a largura da viewport.

Servidor apenas local `127.0.0.1:4203`, cache absoluto em `/private/tmp/leoflow-reports-vite-cache`, HMR e watch desligados. Todas as APIs, a autenticação e os recibos usam fixtures interceptadas; fontes remotas também são respondidas localmente. Nenhuma gravação ou mensagem remota foi enviada.

## Validação

- 66 testes focais passaram: painel 25; snapshot/exportação 3; Resumo Diário 1; parser de importação 26; merge de revisões 11.
- 4 E2E de importação passaram: texto desktop/mobile; reimportação seletiva; PNG real reconhecido pelo OCR local e salvo apenas após revisão explícita.
- Typecheck e ESLint focal passaram.
- O harness `tests/e2e/block2-reports.spec.js` captura os quatro contextos, salva apenas na fixture após o botão explícito, gera a prévia, baixa PDF e XLSX, verifica imutabilidade após foco e abre a visão atual por ação explícita. Os recibos por contexto registram as gravações sintéticas e zero solicitações externas não interceptadas.

Sem commit, push, merge ou publicação. A evidência comprova a execução local com APIs sintéticas; não comprova envio ao Telegram ou mutação em produção.


## Coordenação da rodada final

Uma reexecução ampliada concorrente encontrou timeouts de 5s em testes que haviam passado; foi interrompida por coordenação do agente principal para não disputar CPU. Logs em `validation/concurrent-*`. As rodadas anteriores verdes foram preservadas. O teste adicional de ATR e os novos passos de verificação de complementos da ausência aguardam execução sequencial, mantendo os mesmos limites e asserções.


## Ajustes da revisão estática final

O resumo salvo conserva até três casas decimais em quantidades, metas e minutos; os percentuais usam até uma casa. Um snapshot com 25,25 metros permanece com 25,25, sem alteração do valor ou do cálculo. Para snapshots legados sem matriz/distribuição por turno, o total do turno aparece como —; os totais conhecidos por unidade e célula continuam preservados. Dois testes adicionais em `SavedDailyReportView.test.jsx` cobrem esses casos com snapshot congelado. A suíte agora contém cinco testes e aguarda o gate sequencial do agente principal.

Nenhum teste, build, navegador ou servidor foi iniciado na revisão estática. `App.jsx` e `appRoutes.js` foram apenas lidos.


## Definição PDF do relatório salvo

O gate sequencial do agente principal aprovou o teste ATR e os cinco testes do snapshot, além do browser desktop claro. A inspeção do PDF real identificou que a seleção automática de colunas do renderer global prefere `produced`, enquanto a definição canônica do Resumo usa `realized`. A correção ficou restrita ao `SavedDailyReportView`: sete colunas da tabela `daily-detail` recebem seleção PDF explícita — Célula, Turno, Unidade, Meta vigente, Realizado, Atingimento e Paradas. Todas as onze colunas, tabelas de análise e KPIs continuam disponíveis no XLSX. Renderer e builder globais não foram alterados.

A definição exportada agora utiliza `snapshot.generatedAt`, gravado no momento da criação do snapshot conforme `buildReportSnapshot` em `reportData.mjs`; o download não troca essa identidade histórica pela hora atual. O teste existente de exportação agora usa o builder canônico real, confere as sete colunas PDF, a quantidade 180, as onze colunas XLSX, o instante histórico, os KPIs e a imutabilidade do snapshot. A suíte permanece com cinco testes. Nenhuma validação foi iniciada pelo owner nesta correção; a nova definição aguarda a revalidação serial do agente principal e nova extração do PDF real.


## Apresentação da data no formulário manual

O cabeçalho usa o mesmo padrão já validado na baixa manual: o input nativo `type=date`, seu valor ISO, label, onChange, calendário e foco foram preservados; uma camada de texto sem eventos de ponteiro apresenta a data em dia/mês/ano. Isso fixa a apresentação `31/10/2026` mesmo quando o navegador desenha o campo nativo no padrão mês/dia/ano. Não foi criado um datepicker customizado. Fontes, testes e CSS do owner foram congelados após esse ajuste, aguardando o gate final do agente principal.

Gate sequencial final do root: teste ATR e cinco testes de snapshot aprovados; após ajuste PDF/data, cinco testes com builder real e desktop browser aprovados novamente. PDF de duas páginas e XLSX contêm as 21 linhas, coluna Realizado, unidade, total 1810 e instante histórico. Ver after/export-content-proof.json e validação consolidada.
