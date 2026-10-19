# Legibilidade da etiqueta em Arial Black

A etiqueta usa Arial Black incorporada no PDF e na representação SVG de
impressão. Todos os textos usam o mesmo peso forte, inclusive nomes dos campos,
datas, medidas e códigos legíveis. O PDF não depende das fontes instaladas na
estação de impressão. O corpo começa em 9 pt (antes, 8 pt) e ajusta o tamanho
conforme o conteúdo, sem truncar campos. No exemplo da foto, passou de 7,75 para
8 pt; pedido, lote e legendas também tiveram seus tamanhos aumentados.
A fonte é carregada somente ao gerar etiquetas e não aumenta o pacote inicial
do painel.

Roteiro e usinagem voltam a campos simples. Foram removidos números em fundo
preto, setas e identificadores A/B destacados. A sequência e os programas dos
dois lados permanecem iguais aos dados cadastrados. A coluna do desenho mantém
o vetor disponível ou o esquema dimensional e mostra somente as medidas,
sem as legendas textuais anteriores, inclusive “Desenho sem escala”.

Continuam os formatos físicos de 105 × 90 mm e 90 × 105 mm, margens de corte,
barras vetoriais de 12 mm, módulos de 0,254 mm e áreas de silêncio. A dimensão
vertical do esquema recebeu espaço próprio para a nova fonte sem invadir a
coluna dos campos. Identificadores ausentes podem ocupar duas linhas no
cabeçalho. Dados extensos que não cabem geram erro antes de baixar/imprimir.

Validação: 38 testes de exportação, modelo e apresentação; PDFs renderizados
nos dois sentidos de alimentação; fonte TrueType incorporada e exclusiva em
todos os textos dos exemplos; campos dentro dos limites físicos da etiqueta;
leitura dos dois Code 128 em renderizações de 203 e 300 dpi nos dois sentidos.
Não foi realizada impressão física na Zebra.
