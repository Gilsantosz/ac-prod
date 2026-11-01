# Integridade: chapas equivalentes por cor no PDF

O resumo de cores do PDF inclui chapas equivalentes por área, separadas por material, formato e espessura. A quantidade de peças por cor e por pedido continua no relatório; os filtros definem o mesmo escopo para peças e equivalentes. A prévia na própria página e o download usam a mesma geração.

A base da chapa vem de uma única sequência de três dimensões em milímetros no material. A área da peça usa `width × height`, uma vez por raiz lógica. O cálculo exige medidas positivas e finitas, espessura compatível e cabimento na chapa, admitindo rotação. Uma cor pode ter várias espessuras ou formatos, que permanecem separados.

Os arquivos atuais não registram a identidade ou o total físico de chapas cortadas. Por isso o PDF identifica os números como equivalentes por área, sem perdas de corte, e não arredonda a soma para alegar consumo real. Medidas ausentes, ambíguas ou incompatíveis ficam a confirmar; somas parcialmente medidas informam a cobertura.

O serviço acrescenta somente as três medidas da peça ao SELECT já paginado da exportação. Não há novas consultas por pedido, alteração de esquema, leitura durante a abertura da página nem escrita em dados de produção. Permanecem os controles de setor, cancelamento, quantidade de raízes, exclusão de reposições e limite de carga.

Validação: 101 testes em quatro arquivos, ESLint e conferência visual de PDFs com 35 pedidos, formatos distintos, cobertura parcial e valores positivos abaixo de 0,001 equivalente. A comparação independente com SQL em 500 raízes reais de 44 materiais coincidiu em todos os grupos, com diferença inferior a 1e-9; 483 peças tinham base válida e 17 permaneceram a confirmar. O cenário de 35 pedidos continua com três páginas.
