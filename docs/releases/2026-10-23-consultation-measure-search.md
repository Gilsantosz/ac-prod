# Busca por medidas e sequência original no PDF

A Consulta de Lotes e Pedidos permite filtrar as peças do lote aberto por
medidas completas ou parciais. A busca aceita `x`, `X`, `×`, espaços e decimais
com ponto ou vírgula. O filtro usa números exatos e respeita a sequência da
origem: `96` não encontra `196`.

O filtro alcança a composição completa antes da paginação e acompanha a seleção
e o relatório PDF. Uma sequência digitada no campo principal com um lote aberto
filtra esse lote, sem iniciar outra consulta de lote. Limpar o filtro restaura
a relação e descarta a seleção anterior.

Tela, detalhes e PDF preservam todas as dimensões presentes na descrição da
peça ou do produto no CSV, inclusive a quarta dimensão. Exemplo: a descrição
`450X96X15X96MM` é apresentada como `450 × 96 × 15 × 96 mm`, em vez de ser
reduzida aos campos de corte `96 × 450 × 15`. As dimensões da matéria-prima não
são usadas como medidas da peça. Os eixos de corte e os dados produtivos
permanecem preservados. Produtos do CSV sem peça física também podem ser
encontrados e incluídos no relatório, mantendo o vínculo auditado de etiquetas.

Validação: testes de busca e interface, regressão de seleção e CSV, 61 contratos
existentes de consulta e PDF A4 real renderizado para verificar as quatro
dimensões e a legibilidade dos códigos de barras. Correção de apresentação e
filtro; não exige migração nem reimportação do CSV existente.
