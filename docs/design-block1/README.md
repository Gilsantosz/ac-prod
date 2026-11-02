# LeoFlow — bloco 1, cinco referências

Esta entrega recompõe apenas as páginas e os estados das cinco imagens enviadas nesta rodada. As capturas anteriores demonstram as diferenças da versão publicada 50d4853; as posteriores usam a mesma fixture, com dados sintéticos.

| Referência | Implementação e evidência |
|---|---|
| 1 — Consulta | [Consulta, CSV e catálogo permanente](consultation/README.md) |
| 2 — Painéis e layout | [Painéis, preferências e modal](productivity/README.md) |
| 3 — Histórico do Kanban | [Identificação, leituras e eventos](kanban/README.md) |
| 4 — Modo TV | [Controles e apresentação TV](productivity/README.md) |
| 5 — Dashboard MES | [Dashboard e central operacional](mes/README.md) |

Os lotes em andamento são a alteração explícita da referência 1: ficam em cards compactos sempre visíveis e paginados, com o lote acessado identificado. Outras funções continuam disponíveis, inclusive as ações menos frequentes em menus e os textos de critérios em disclosures acessíveis. Os modais de detalhes existentes foram preservados.

O preset dos Painéis tem três colunas e cinco gráficos: comparação/distribuição à esquerda, confirmações por hora no centro com duas alturas, lotes/comparação de turnos à direita. Tendência e indicadores adicionais continuam disponíveis no modal. Apenas configurações legadas comprovadamente automáticas migram; geometrias personalizadas são preservadas e podem ser restauradas explicitamente.

O MES usa o período real de sete dias, agregados completos e paginação com contagem do servidor. O campo Responsável não é preenchido pelo produtor atual: a atribuição deve ser explícita para habilitar o filtro. As curvas mostram registros por dia classificados pela situação atual; não afirmam histórico de transições ou variações percentuais sem dados.

A publicação deve seguir os gates oficiais do repositório e comprovar o SHA público. Capturas sintéticas não substituem essa comprovação ou um ensaio de capacidade. Os testes de capacidade continuam suspensos; não houve migração ou contratação nesta revisão.

## Ativação no frontend

A regra adicional do usuário foi aplicada: [Dashboard MES agora aparece no menu e nos atalhos](navigation/README.md), com a mesma permissão da central e rota direta preservada. Não é apenas um componente escondido.
