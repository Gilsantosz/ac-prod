# Bloco 1 · Painéis de Produtividade e Modo TV

Referências: [imagem 2](references/image2.png) para dashboard e modal; [imagem 4](references/image4.png) para TV. [Galeria comparativa](comparison.html), [recibo com hashes](verification.json) e [resultado integral do navegador](browser-results.json).

## Auditoria antes da edição

O dashboard anterior mostrava dois gráficos por linha, deixava os primeiros gráficos a cerca de 568 px do topo e distribuía 10 painéis sem a composição da imagem 2. O modal tinha linhas altas, checkbox, select e duas setas, chegando a cerca de 780 px de altura. No TV, banner e barra separada duplicavam fullscreen e atualização; os KPIs eram menores e os gráficos tinham altura fixa. As capturas anteriores usam o mesmo fixture e os mesmos tamanhos/temas das posteriores.

## Composição entregue

O dashboard tem período/data/turno/célula no cabeçalho; setor/relatório/exportação/Layout/TV na faixa seguinte; quatro cartões com bordas verde/azul/roxa/laranja; e o padrão de cinco painéis da referência. A esquerda contém célula e donut; confirmações por hora ocupa as duas alturas centrais; lotes e turnos ficam à direita. Tendência Semanal começa desligada. O modal mantém seis linhas compactas, alças de arraste, visibilidade, Normal/Largura total e Cancelar/Salvar. Quatro indicadores adicionais continuam acessíveis em Outros indicadores.

O TV reúne setor/célula/layout e navegação/pausa/fullscreen/atualização/saída em um cabeçalho. Mostra quatro KPIs grandes e dois gráficos amplos por página; a alternância usa 20 segundos. Os controles de rotação entre células de 12 segundos permanecem em opções da célula, assim como tema e configuração de painéis. A marca LEO e os identificadores de contexto foram preservados. O donut acompanha a altura real de seu frame e tem o total centralizado no furo.

As metas usam marcadores reais, sem alterar quantidades. O gráfico horário mostra volume confirmado e acumulado com hora conhecida: registros sem hora permanecem explícitos e não recebem horário inferido. A unidade física foi retirada somente do cartão de atingimento; o percentual e a explicação de cálculo permanecem.

## Preferências e migração

O algoritmo compara a grade persistida com a geometria exata que o algoritmo legado geraria para a ordem, visibilidade e larguras salvas. Se tudo é o padrão legado completo, adota o novo preset de cinco painéis. Se a grade é gerada mas contém escolhas de ordem/visibilidade/largura, conserva essas escolhas e aplica a nova geometria normal. Se algum retângulo difere do padrão legado, conserva a geometria personalizada inteira. A migração é feita em memória ao carregar; não dispara atualização remota. A próxima alteração intencional grava o JSON com gridPresetVersion: 2.

Restaurar grade de 3 colunas é uma ação explícita dentro de Layout. Ela só é aplicada ao Salvar; Cancelar mantém o perfil intacto. O reset informa que posição e altura voltam ao padrão e conserva ordem, visibilidade e escolhas de largura total. O teste de perfil legado confere o padrão completo migrando, um perfil com altura personalizada e largura total preservadas, cancelamento e reset confirmado.

## Evidência e validação

| Estado | Antes | Depois |
|---|---|---|
| Dashboard 1440 claro | [PNG](evidence/before/dashboard-1440-light.png) | [PNG](evidence/after/dashboard-1440-light.png) |
| Dashboard 1440 escuro | [PNG](evidence/before/dashboard-1440-dark.png) | [PNG](evidence/after/dashboard-1440-dark.png) |
| Layout 1440 claro | [PNG](evidence/before/layout-1440-light.png) | [PNG](evidence/after/layout-1440-light.png) |
| Layout 1440 escuro | [PNG](evidence/before/layout-1440-dark.png) | [PNG](evidence/after/layout-1440-dark.png) |
| TV 1440 claro | [PNG](evidence/before/tv-1440-light.png) | [PNG](evidence/after/tv-1440-light.png) |
| TV 1440 escuro | [PNG](evidence/before/tv-1440-dark.png) | [PNG](evidence/after/tv-1440-dark.png) |
| Dashboard 390 escuro | [PNG](evidence/before/dashboard-390-dark.png) | [PNG](evidence/after/dashboard-390-dark.png) |
| Layout 390 escuro | [PNG](evidence/before/layout-390-dark.png) | [PNG](evidence/after/layout-390-dark.png) |
| TV 390 escuro | [PNG](evidence/before/tv-390-dark.png) | [PNG](evidence/after/tv-390-dark.png) |

89 testes unitários passaram em 11 arquivos, incluindo os 42 testes de metas vigentes. Os oito cenários passaram juntos na execução final (50,0 s), incluindo os seis cenários anteriores, 390 px claro e a TV no tamanho exato da referência 4. Nenhuma assertion de negócio foi removida. O navegador verificou dados numéricos, cancelamento sem gravação, arraste pelo teclado, resize real por mouse e teclado, ocultação, largura total, persistência e recarregamento, migração legada e controles de TV. As capturas de 390 confirmam o footer do modal no viewport e ausência de overflow horizontal.

O fixture contém somente dados sintéticos e aplica o calendário explícito do sábado 31/10/2026. Os valores 1240 / 1600 / 77,5% / 18 min são calculados pelo código real. APIs remotas são interceptadas e gravações de negócio são rejeitadas. As únicas escritas permitidas são preferências de layout em memória. Nenhuma migração de banco, operação remota, commit ou publicação foi executada por este agente. Build, integração e publicação permanecem com o root.


## Conferência final de paridade visual

A revisão das imagens 2 e 4 identificou e corrigiu cinco diferenças de interface: backdrop escuro e desfocado; modal alongado; informações de apoio entre KPIs e gráficos; valores absolutos adicionais na legenda do donut; e legenda/marcadores adicionais no comparativo por turno. O modal desktop agora mede 518 px de largura e até 400 px de altura, com seis linhas e Cancelar/Salvar. Ajuda, restauração e quatro indicadores extras permanecem no disclosure Mais opções, fechado por padrão. O backdrop claro e sem blur é selecionado somente para este modal; a primitiva e os demais diálogos permanecem intactos.

Os gráficos seguem diretamente os quatro KPIs. A cobertura de metas reutiliza o mesmo componente no disclosure, sem duplicar os cálculos; sua posição padrão permanece ativa nos outros consumidores. Status, unidades, ajuda e atualização continuam acessíveis. A legenda do donut mostra nome e percentual; a quantidade continua no tooltip. O comparativo por turno preserva a meta no tooltip, com 1.350 peças verificadas no navegador. A TV tem verificações novas para ausência de scroll interno e gráficos inteiros no viewport.

As capturas finais foram abertas com view_image e comparadas com as referências, incluindo modal claro desktop, dashboard, TV claro/escuro e modal móvel claro/escuro. A referência 2 tem 1286 × 726 pixels e a 4 tem 1298 × 732; a evidência desktop usa 1440 × 1000. Diferenças de valores, seleção de setor/célula, quantidade de turnos/apontamentos e forma da curva horária seguem os dados sintéticos, sem forçar dados para imitar uma imagem.

O tema claro móvel foi acrescentado nesta rodada. Não há captura anterior de 390 px claro nesta matriz; as três imagens abaixo documentam somente o estado final:

- [Dashboard 390 claro](evidence/after/dashboard-390-light.png)
- [Layout 390 claro](evidence/after/layout-390-light.png)
- [TV 390 claro](evidence/after/tv-390-light.png)


A [captura TV no tamanho exato da referência 4](evidence/after/tv-1298-light-reference.png) usa 1298 × 732, sem o shell da aplicação. O [recibo geométrico](evidence/after/exact-reference-tv-1298-light.json) confirma scrollHeight 732, largura 1298, fim dos KPIs em 345,5 px, início dos gráficos em 361,5 px (intervalo de 16 px) e fim em 713,5 px. A imagem foi inspecionada visualmente após a execução. O título da meta cabe em uma linha e os gráficos ficam inteiros. Nenhum dado foi alterado para reproduzir os valores ilustrativos dos seletores da referência.
