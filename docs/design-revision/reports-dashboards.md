# Revisão estrutural — painéis e relatórios

Base auditada: `94f365f9a7d857a539ca0343ad7026e97f16c9ba`, checkout isolado `/private/tmp/leoflow-design-complete-20261102`, repositório `Gilsantosz/ac-prod`.

## Auditoria anterior à implementação

| Rota / composição | Lacuna verificável na base | Correção de composição necessária | Contratos a preservar |
| --- | --- | --- | --- |
| Painéis de Produtividade | Cabeçalho/filtros, ações, cobertura de pessoas, origem, histórico anual, atualização e aviso externo antecedem os KPIs. Cards executivos têm várias linhas metodológicas, barra e explicação no corpo. O comparativo/donut/hora fica distante do primeiro recorte. | Cabeçalho e barra de filtros compactos; quatro KPIs primeiro; gráficos em grade; contexto/metodologia acessível em bloco secundário recolhível. Manter layout personalizado e todos os painéis. | Consultas serializadas, setor, unidade, origem externa, metas/calendário, atualização, layout salvo, exportações, alertas e TV. |
| Modo TV | Reutiliza todo o dashboard, incluindo várias camadas de status/unidade antes dos gráficos e banner grande. | Faixa de marca/filtros/saída compacta, KPIs e área de painéis com prioridade visual; preservar alternância de páginas e controles de tela cheia. | Setor, filtro de célula, atualização, tema, fullscreen e alternância de 20 segundos. |
| Relatórios Analíticos | Produção usa quatro KPIs e dois gráficos; tendência exibe três gráficos sucessivos em largura total. As referências mostram faixa por célula e um gráfico principal com dois complementares. | Faixa de métricas por célula do recorte real; produção/meta e priorização lado a lado; tendência principal grande e dois gráficos secundários na linha seguinte. | Período, unidade, origem, célula/turno, comparações, exportação, vínculos com metas e mensagens de erro/sem base. |
| Resumo Diário | Cobertura antecede título; editor manual antecede KPIs e análise inteira; metodologia ocupa uma faixa solta. | Título/filtros, leitura de indicadores e área manual com hierarquia clara, contexto secundário; o modo manual mantém todos os controles sem empurrar a prévia para um rodapé desconectado. | Visão anual, filtros imediatos, refresh, sumários por unidade, matriz, fechamento de turno, snapshot salvo e exportações. |
| Relatório manual | Produção/embalagem/absenteísmo/metas/observações e configuração/prévia são uma sequência vertical. | Área de edição em duas colunas; embalagem, absenteísmo e metas organizados em painéis; opções/ações à esquerda e prévia à direita. | Mesmos campos, estado do rascunho, revisão, troca de data/turno/setor, confirmação de substituição e `Salvar / atualizar relatório`. |
| Importar imagem / texto | Entrada, OCR, interpretação, associação e confirmação compartilham uma coluna. | Entrada/fonte à esquerda, prévia editável/associações e confirmação à direita; mobile empilhado. | OCR local, limite de recursos, cancelamento, câmera/galeria/texto e regras atuais de registro: imagem válida registra automaticamente; texto exige ação explícita. |
| OEE | Gradiente verde definido inline diverge da referência e os quatro indicadores são grandes gauges antes do gráfico/tabela. | Página coerente com a família de relatórios; quatro indicadores compactos e gráfico/tabela com hierarquia de análise. | Disponibilidade × performance × qualidade, unidade física, motivos de base incompleta, filtros, ocorrências e exportação. |
| IA operacional / relatório gerado | Solicitação já tem duas colunas, mas usa o cabeçalho industrial antigo; prévia tem leitura/ações em duas colunas e eficiência abaixo. | Cabeçalho e navegação coerentes; solicitação com resumo lateral; resultado em três colunas leitura/ações/eficiência, com lotes em tabela abaixo. | Todos os filtros/opções, conversa existente, histórico, destinatários, agendamento, envio explícito e exportação. |

## Limites

Nenhum número das imagens será usado como dado do produto. Funções, consultas e regras existentes serão mantidas. Nenhuma carga de capacidade, mutação de produção, envio externo, migration, infraestrutura, commit ou push pertence a esta frente. Modais de detalhes existentes permanecerão com conteúdo e fonte intactos.

## Referências e implementação

As referências numeradas estão no [índice visual durável](/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/design-revision-references/index.md). Todos os números das capturas de QA são sintéticos; nenhum número das referências foi incorporado ao produto.

| Referência | Estado verificado | Implementação específica | Captura comparativa |
| --- | --- | --- | --- |
| 39 | Dashboard | Header/filtros e ações reunidos; quatro KPIs compactos; ordem inicial célula/donut/hora/lotes/turnos; drag/resize/layout salvo conservados; contexto anual e cobertura recolhíveis. | `dashboard`, `dashboard-layout` |
| 09 | Modo TV | Marca/contexto compacto, quatro KPIs e gráficos priorizados; fullscreen/refresh visíveis; navegação, rotação, tema e saída conservados. Tokens do workspace aplicados também ao kiosk, que está fora do AppLayout comum. | `tv` |
| 19 | Relatórios / Tendência | Célula/turno/origem/mês no header; sete cards derivados das células reais do recorte; tendência principal grande; OEE/produtividade lado a lado. Métricas metodológicas originais recolhíveis. Eixo Y sem corte e primeira série visível no escuro. | `reports-production`, `reports-trend` |
| 16 | Relatório manual | Produção em tabela dos três turnos à esquerda; embalagem, absenteísmo e metas à direita; vínculos de célula/máquina, recursos adicionais, observações, ausências e revisões preservados. | `daily-manual`, `daily-manual-detail` |
| 21 | Importação | Fonte/foto/texto à esquerda; reconhecimento editável e associações à direita; empilhamento no celular. Mesmos limites, cancelamento e handlers. | `manual-import` |
| 24 | Prévia manual | Aba própria mantém o formulário montado; formato, metas, save/reload/copy/share/texto/export à esquerda; documento à direita gerado pela mesma definição de PDF/XLSX/CSV. Indicação de rascunho não salvo explícita. | `manual-preview`, `manual-preview-detail` |
| 17 | Resumo salvo | Header com revisão, contexto do snapshot, exportação e link aos dados atualizados; quatro KPIs; matriz/células à esquerda e turno/registro da entrega à direita. Não consulta produção atual para substituir o snapshot. | `daily-saved` |
| 25 | Prévia operacional | Título/ações, quatro KPIs, três colunas leitura/sugestões/eficiência e tabela de lotes abaixo; opções de inclusão, envio e PDF preservados. | `ai-preview` |
| 26 | Solicitação de relatório | Formulário existente de duas colunas mantido com todos os filtros/opções/resumo. Ao gerar, abre a própria prévia; voltar aos filtros conserva o formulário montado. Histórico/gestores/envios/logs/agendamentos intactos. | `ai-request` |
| Família 19/39 e estilo 44 | OEE | Quatro indicadores compactos, sem gradiente verde inline; gráfico/tabela e filtros/exports preservados. Ausência de base segue como “— / SEM BASE”; motivos por grupo ficam disponíveis após os indicadores em bloco recolhível. | `oee` |
| Família 16/17 | Resumo diário | Header/filtros e quatro indicadores; produção nas demais unidades e metodologia em blocos secundários; gráficos, matriz, fechamento, anos e exportações preservados. | `daily-summary` |

O texto `atrLots` do contrato manual continua editável e é incluído no documento/exportação existente. O contrato não contém produto, quantidade e status estruturados de cada lote para reproduzir a tabela demonstrativa da imagem16. Esses campos não foram fabricados nem inferidos do texto. A tabela operacional da imagem25 usa os lotes reais já fornecidos pelo serviço da IA.

## Evidência comparativa e comportamento

- Base ANTES: checkout limpo `94f365f9a7d857a539ca0343ad7026e97f16c9ba` em `/private/tmp/leoflow-design-release-94f365f`, servido localmente em4187. DEPOIS: checkout desta revisão em4175. Sem publicação nesta frente.
- Fixture idêntica nas duas fases: 15dias de produção, sete células, um lote, snapshot salvo e identidade sintética; data fixa31/10/2026. Sábado sem calendário planejado mantém corretamente a mensagem de base incompleta nos indicadores ao vivo. Snapshot salvo tem os valores confirmados da fixture própria.
- Chrome 1440×1000 claro e 390×844 escuro; 12 estados por fase mais o modal Configurar painéis, cancelado sem salvar. Fronteira de rede local, todas as chamadas Supabase interceptadas, WebSockets encerrados. A geração de IA usa persistência simulada exclusivamente em memória; nenhum save manual, OCR de imagem ou envio externo é acionado.
- [ANTES desktop](evidence/reports-before/results-1440-light.json) e [ANTES celular](evidence/reports-before/results-390-dark.json): 2testes passaram. [DEPOIS desktop](evidence/reports-after/results-1440-light.json) e [DEPOIS celular](evidence/reports-after/results-390-dark.json): 2testes passaram. Zero `pageerror`, zero escrita de negócio e zero overflow do documento. As capturas aguardam a animação dos gráficos antes da gravação.
- 80testes unitários/de interação distintos passaram em10arquivos: formulário manual25, importação18, filtros18, Resumo1, Reports3, solicitação IA2, dashboard manual4, donut2, layout5 e marca TV2. Filtros/OEE e Resumo foram repetidos após os últimos ajustes. ESLint e `git diff --check` do escopo passaram.
- Duas expectativas antigas de apresentação foram atualizadas: embalagem agora usa tabela; a navegação da TV percorre as páginas até localizar lotes, já que célula/donut/hora têm prioridade inicial. Os checks de valores, escopo, formulários e handlers foram preservados.
- [Integridade dos diálogos](evidence/report-dialog-integrity.json): sete arquivos de diálogos existentes estão byte a byte idênticos à base, com SHA256 registrados. Inclui detalhes por célula, alertas, insights, fechamento/envio, configuração de layout e diálogos de e-mail/agendamento. Nenhum detalhe foi reescrito.

30 capturas ANTES em `evidence/reports-before/` e 30 DEPOIS em `evidence/reports-after/`; sufixos `-1440-light.png` e `-390-dark.png`. Os recortes `*-detail-*` mostram a tabela de produção e o documento manual mais abaixo na rolagem.

Exemplos: [dashboard antes](evidence/reports-before/dashboard-1440-light.png) / [depois](evidence/reports-after/dashboard-1440-light.png), [tendência antes](evidence/reports-before/reports-trend-1440-light.png) / [depois](evidence/reports-after/reports-trend-1440-light.png), [prévia manual antes](evidence/reports-before/manual-preview-1440-light.png) / [depois](evidence/reports-after/manual-preview-1440-light.png), [prévia operacional antes](evidence/reports-before/ai-preview-1440-light.png) / [depois](evidence/reports-after/ai-preview-1440-light.png).

## Contratos de persistência e integração

A reorganização não muda os contratos da base94f. Em particular, a imagem válida reconhecida pelo fluxo atual de OCR pode registrar automaticamente quando `onRegister` está disponível e a validação permite; mensagem digitada mantém registro explícito. A memória histórica de outubro descrevia outra regra e não foi usada para alterar o comportamento atual. O QA de design analisa texto e não grava. Rascunho, save/revisão, merge e conflitos continuam nos mesmos handlers.

WhatsApp, Telegram, e-mail e Drive dependem das integrações e configurações reais existentes. Não foram criadas conexões, botões fictícios, envios ou mutações novas. O sucesso da fixture local comprova composição e interação local; não comprova entrega por provedor, capacidade de produção ou publicação.

A evidência do modal Configurar painéis (referência39) inclui quatro PNGs `dashboard-layout-*`, com 2 testes ANTES e 2 DEPOIS passados. Os [resultados de layout](evidence/reports-after/layout-results-390-dark.json), [80 testes focados](evidence/reports-unit-results.json) e [manifesto visual com hashes](evidence/report-visual-manifest.json) permitem conferir as capturas. Componentes operacionais adicionais em espera estão documentados em [standby-components.md](standby-components.md).

O par do recorte de edição manual foi completado também na base (seções originais por máquina), com dois casos adicionais passados em 10,1s e zero escrita/erro. Total deste domínio e componentes adicionais: 74 PNGs com hashes atualizados.
