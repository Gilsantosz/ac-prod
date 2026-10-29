# PDF dos pedidos filtrados na integridade do lote

## Comportamento

O painel de Integridade de Lote oferece **Baixar relatório PDF** ao selecionar um lote geral com pedidos nos filtros. O relatório usa exatamente a lista filtrada por cliente/pedido, andamento, célula concluída e equilíbrio. Pedidos recolhidos também entram; nenhum pedido fora do filtro é acrescentado.

Cada pedido inclui cliente, cores/padrões, material, quantidade de peças originais por cor/material, totais, peças prontas para separação, pendências, anomalias e andamento por célula. O resumo mostra os totais do filtro, o tamanho da seleção, o setor e os filtros usados. Andamento da rota e integridade por peças prontas são apresentados separadamente. Campos desconhecidos permanecem identificados; o PDF não libera fechamento de produção.

## Arquitetura

- Os módulos de dados/PDF e jsPDF são carregados somente após o clique. Não há consulta de cores no carregamento normal.
- A consulta usa as permissões existentes de `production_pieces`, o lote geral selecionado e somente os identificadores dos pedidos filtrados. Lê sete campos em páginas ordenadas de 500 registros, com grupos de até 100 pedidos e uma consulta por vez. Não há consulta individual por peça.
- As cores usam o parser compartilhado `pieceMaterialAppearance`: cadastro explícito, padrão literal de MDF/MDP ou "Não informada". Cor da cava fica identificada separadamente.
- As quantidades seguem as raízes lógicas do bundle de acompanhamento: uma peça original por registro, incluindo originais substituídas, sem duplicar reposições e sem canceladas. Não usa `SUM(quantity)`. Valida a contagem com o resumo já carregado para recusar resultados parciais.
- Timeout de 15 segundos por leitura e limite de 50 mil registros. Um limite ou falha produz erro recuperável, sem baixar um relatório incompleto.
- Mudanças de filtros, lote, usuário, versão de permissões, setor ou saída da página cancelam a operação pendente. O download revalida o contexto após a geração.
- Tabelas repetem cabeçalhos e dividem textos longos entre páginas. A geração cede a execução regularmente, inclusive para um único pedido com muitas cores.
- Sem nova dependência, alteração de esquema, mudança em consultas de outras páginas ou alteração no fluxo de importação.

## Validação

- 102 testes em oito suites: dados, exportação real com jsPDF, integração dos filtros/cancelamento, integridade existente, identificadores, bundle, paginação e serviço de acompanhamento.
- ESLint dos seis arquivos JavaScript/JSX alterados.
- PDF real de cinco páginas, três pedidos e 39 grupos de cores, com nomes longos e tabela de várias páginas; extração de texto e inspeção visual das páginas renderizadas.
- Consultas somente leitura sob JWT/setor LSM: lote 15974 com 35 pedidos/3.061 raízes e lote 15955 com 35 pedidos/2.476 raízes, sem divergência entre resumo e cores. Os oito faltantes documentados do lote 15955 não integram `total_pieces` dessa página; o relatório preserva o conceito existente.
- Consulta real de um pedido com 173 peças utilizou `idx_production_pieces_batch_lot` (7,647 ms de execução nessa amostra). Não representa o tempo total de geração de qualquer relatório.

Não foi feito teste manual autenticado no navegador. Os testes de interação usam a página real com respostas controladas; a consulta autenticada real foi verificada separadamente em modo somente leitura.
