# Integridade: cores e quantidades por pedido e por lote

O PDF de integridade apresenta as cores e respectivas quantidades de cada pedido, além de um resumo compacto com a soma por cor dos pedidos incluídos no relatório. Os filtros da página definem o escopo dos dois níveis; o resumo não inclui pedidos ocultos pelos filtros.

Acabamentos iguais são somados mesmo quando vêm de materiais ou espessuras diferentes. Cores de cava diferentes permanecem identificadas. Cor ausente aparece como “Não informada”; quantidade desconhecida permanece “A confirmar”. A leitura existente de peças, o isolamento por setor e o controle de cancelamento continuam responsáveis pela origem dos dados. A agregação do resumo usa a mesma fotografia dos pedidos e não adiciona consultas ao banco.

A visualização na própria página e o download usam o mesmo PDF. O resumo cabe em duas colunas, repete cabeçalhos quando necessário e preserva todos os nomes e quantidades nas quebras de página. O processamento continua cedendo tempo à interface durante relatórios extensos.

Validação: 65 testes em três arquivos cobrem agregação, filtros, cava, quantidades desconhecidas, cancelamento, leitura de peças e prévia. ESLint aprovado nos arquivos alterados. Um PDF sintético de 35 pedidos e 350 peças foi gerado e renderizado para conferir totais por cor, legibilidade e paginação em três páginas.
