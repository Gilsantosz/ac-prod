# Integridade do lote, Marcenaria e rotas produtivas

Revisão de composição no checkout `Gilsantosz/ac-prod`, branch `codex/leoflow-design-complete-20261102`, base `94f365f9a7d857a539ca0343ad7026e97f16c9ba`. Antes servido na porta local 4194; depois na 4174. Estas três telas não têm imagem exclusiva entre as 50 referências. A composição usa os padrões de consulta hierárquica da referência 46, lista / editor da 35, métricas e tabela da 18 e tema escuro da 44, mantendo a estrutura operacional própria de cada página.

## Auditoria por página

| Rota / componente real | Lacuna antes | Correção de composição | Função adicionada | Evidências |
| --- | --- | --- | --- | --- |
| `/marcenaria`, `JoineryWorkbench.jsx` em `components/traceability` | Cartões de peças verticais com repetição de estrutura; fila sem pesquisa; contadores sem hierarquia de KPIs | Fila lateral em painel próprio, lote selecionado à direita, quatro KPIs reais e tabela compacta de peça / etiqueta, material / medidas, etapa e situação. Orientação e ações de coleta / atualização em faixa superior | Pesquisa local da fila por lote, pedido ou cliente. Seleção continua visível mesmo quando a fila não contém mais o lote; pesquisa da fila não apaga o lote selecionado | `joinery-queue`, `joinery-selected`, `joinery-search` |
| `/rotas-produtivas`, `RouteTemplatesManager.jsx` em `components/routing` | Cartão de página em torno dos cartões internos; lista sem pesquisa / filtro de situação; seleção só por clique em contêiner | Cabeçalho próprio, quatro métricas derivadas dos dados, lista lateral em painel e fluxo de etapas em painel próprio. Formulário existente e etapas continuam juntos no mesmo espaço operacional | Busca local por roteiro, descrição, material, aplicação ou tipo; filtro ativos / inativos; seleção por Enter / Espaço; rótulos explícitos nas ações de edição, exclusão e movimentação | `routes-list`, `routes-selected`, `routes-edit` |
| `/integridade-lote`, `LotIntegrity.jsx` | Cabeçalho e ações separados; sem resumo do recorte; filtros de pedido sem ação para restaurar o conjunto | Cabeçalho integrado às ações, linha de quatro métricas de dados reais (lotes carregados, pedidos do lote, pedidos nos filtros, células concluídas), painel de seleção e filtros compactos. Hierarquia lote / cliente / pedido e detalhes existentes mantidos | Limpar filtros de pedido restaura pesquisa, andamento, célula concluída e equilíbrio no estado local. Pesquisa e seletores passam a ter nomes acessíveis explícitos | `integrity-overview`, `integrity-detail`, `integrity-flow`, `integrity-audit` |

As métricas mostram `—` para dados que dependem de um lote / roteiro ainda não selecionado. A contagem de lotes informa o recorte carregado e o total do catálogo separadamente. Não há números demonstrativos no produto.

## Preservação de controles

| Área | Controle anterior | Resultado após a mudança |
| --- | --- | --- |
| Marcenaria | Ir para Coleta / Bipagem e Atualizar | Mesmos destinos, handlers e estados de carregamento |
| Marcenaria | Selecionar lote, buscar peça, filtrar todos os seis estados | Preservados; a pesquisa adicional da fila é independente |
| Marcenaria | Progresso, total excluído do cálculo, material, cor, medidas, identificação e etapa atual | Mesmos dados exibidos em métricas / tabela; nenhuma coluna operacional removida |
| Marcenaria | Página anterior / próxima com 50 peças, atualização periódica e subscriptions | Contratos, timers, cleanup e retenção de lote selecionado preservados |
| Rotas | Novo, editar, excluir com confirmação e formulário de todos os campos | Mesmos handlers e `guardMutation`; mesmos campos nome / descrição / tipo / material / aplicação / pular etapa / conferência final / embalagem / ativo |
| Rotas | Cancelar e fechar o formulário | Mesmas ações locais; sem gravação ao cancelar |
| Rotas | Adicionar etapa, obrigatoriedade, mover para cima / baixo, remover etapa | Mesmos handlers, ordem, limites e permissões; novos rótulos facilitam teclado e leitores de tela |
| Integridade | Catálogo paginado, pesquisa do lote, links do lote e seleção de cliente / pedido | Preservados com as mesmas consultas limitadas e escopo de usuário / permissões / setor |
| Integridade | Filtros, prévia PDF, download PDF, atualização e erros | Mesmos handlers e guardas; limpar filtros apenas redefine o estado local |
| Integridade | Integridade, peças fora de fluxo, auditoria, identificadores, anomalias e liberação especial | Detalhes mantidos; nenhuma alteração nos critérios de fechamento, liberação, justificativa, autorização ou auditoria |

Os dois diálogos finais de `LotIntegrity.jsx`, a partir de `<Dialog open={Boolean(pdfPreview`, estão byte a byte iguais à base. Os componentes compartilhados de detalhes e hierarquia não foram editados. As mudanças de aparência estão em `operations-admin.css`, restritas às páginas. Nenhuma primitiva foi alterada.

## Verificação e evidência

- `JoineryWorkbench.test.jsx`, `LotIntegrity.test.jsx`, `LotIntegrity.identifiers.test.jsx` e `LotIntegrity.pdf.test.jsx`: **37/37 testes aprovados em quatro arquivos**. Incluem consulta sem baixa, preservação da seleção após liberação, realtime / cleanup, consistência do resumo, leitura limitada e guardas do PDF ao mudar usuário / setor / permissões / filtros.
- ESLint dos cinco arquivos de página / componente alterados: aprovado.
- `tests/e2e/operations-admin-reference.spec.js`: **2/2 antes e 2/2 depois**, 1440 claro e 390 escuro. Dez estados por resolução, **20 PNGs por fase**. Pesquisa de peça / fila / roteiro, cancelamento de edição e limpeza dos filtros de integridade exercitados. Zero erro JavaScript, zero overflow e zero mutação executada.
- Evidências: [antes](evidence/operations-admin/before), [depois](evidence/operations-admin/after). Cada nome acima tem sufixo `-1440-light.png` e `-390-dark.png`. Os manifests de cada resolução registram geometria, erros e tentativas de mutação.
- Dados e identidades sintéticos; rede externa interceptada e WebSockets fechados. Nenhuma baixa produtiva, alteração de roteiro, fechamento de lote, autorização especial ou envio real ocorreu.

Esta evidência comprova a composição e interação local. Não representa publicação nem substitui o build integrado e os gates oficiais de release.
