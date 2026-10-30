# PDF resumido e visualização na integridade do lote

O relatório usa uma única tabela de pedidos filtrados com pedido/cliente, cores e quantidades, total de peças, prontas para separação, pendentes e integridade. O cabeçalho traz lote, setor, data e resumo do filtro. Somente filtros ativos são listados.

Foram retiradas as tabelas de todas as células, repetições de totais, materiais com dimensões, gargalo e textos explicativos por pedido. Cores iguais no mesmo pedido agregam suas quantidades, mantendo a cor da cava separada. Valores desconhecidos continuam identificados. A paginação não corta pedidos, cores ou textos longos; um pedido maior que uma página recebe indicação de continuação.

O novo botão **Visualizar PDF** abre uma prévia dentro da própria página, sem iniciar download. **Baixar relatório PDF** permanece disponível, e a prévia oferece **Baixar este PDF** para salvar o arquivo já gerado, sem outra consulta ao banco. O visualizador usa um Blob local no navegador; nenhum documento é encaminhado a um serviço externo.

As URLs da prévia são revogadas ao fechar, sair da página ou trocar lote, filtros, usuário, permissões ou setor. A preparação e o download revalidam o contexto após operações assíncronas. A geração continua sob demanda, com processamento cooperativo; não acrescenta consultas ao carregamento normal nem altera o banco. A política CSP permite somente `blob:` em `frame-src` para esta visualização, mantendo bloqueadas molduras remotas e preservando as demais diretivas.

Validação: 45 testes (27 do PDF, 15 da página e três da política CSP), ESLint dos arquivos JavaScript/JSX alterados, revisão independente e conferência visual de um PDF real com 35 pedidos/350 peças em três páginas, incluindo cores agregadas e nome longo. Não foi feita validação manual autenticada no navegador; a interação da página real foi verificada por testes de DOM e o PDF gerado foi renderizado para inspeção.
