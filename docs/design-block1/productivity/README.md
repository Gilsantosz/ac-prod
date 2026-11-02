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

44 testes unitários passaram em 9 arquivos; 6 casos de navegador passaram na execução final. O navegador verificou dados numéricos, cancelamento sem gravação, arraste pelo teclado, resize real por mouse e teclado, ocultação, largura total, persistência e recarregamento, migração legada e controles de TV. As capturas de 390 confirmam o footer do modal no viewport e ausência de overflow horizontal.

O fixture contém somente dados sintéticos e aplica o calendário explícito do sábado 31/10/2026. Os valores 1240 / 1600 / 77,5% / 18 min são calculados pelo código real. APIs remotas são interceptadas e gravações de negócio são rejeitadas. As únicas escritas permitidas são preferências de layout em memória. Nenhuma migração de banco, operação remota, commit ou publicação foi executada por este agente. Build, integração e publicação permanecem com o root.
