# Produtos do CSV e desenhos no relatório A4

Produtos documentados no CSV sem peça física vinculada agora podem gerar uma
etiqueta de identificação, após revisão dos dados e das medidas. A seleção mista
preserva as etiquetas físicas e acrescenta as referências de produtos sem
vínculo, sem omiti-los silenciosamente. A reposição mantém seu escopo físico e
suas permissões anteriores. O modelo comum continua recusando produtos do CSV;
o modo de referência é explícito e usado somente após a revisão na consulta.

No caso do lote 15940/pedido 146572, o PCP contém os componentes de marcenaria,
incluindo chapas de tamburato, enquanto os itens TAMB01.00014226, .00014228 e
.00014229 aparecem como produtos do CSV sem correspondência individual. A
correção não atribui a um produto acabado o desenho ou o programa de uma chapa.
O detalhe oferece acesso aos componentes do pedido autorizado no PCP.

A descrição `TAMBURATO 1436X42X215MM 1436X215X42X215MM PEROLA ABSOLUTO`
contém duas ordens de medidas. A revisão sugere 1436 × 215 × 42 mm a partir da
sequência de quatro dimensões repetidas, permite corrigir ou limpar os campos
e exige confirmação atual. Sugestões só são usadas na referência ilustrativa;
o parser de eixos físicos permanece igual. Descrições divergentes ou ambíguas
sem proposta consistente ficam com medidas não informadas. Alterar valores
desmarca a confirmação; uma revisão expira após um minuto. Trocar arquivo,
filtro, lote, setor ou composição fecha uma revisão anterior.

A etiqueta de referência imprime o pedido, lote, item, descrição, quantidade,
arquivo e linha do CSV. Não possui barras de coleta ou programas de usinagem.
O esquema é marcado como ilustrativo; dimensões ausentes geram uma referência
sem cotas, em vez de bloquear o documento. Não são criados registros físicos,
leituras, baixas ou vínculos de produção, e os dados originais não são editados.

No relatório A4 foram retirados o bloco de filtros, a descrição da seleção,
a data de consulta e os textos gerais de cálculo destacados pelo usuário.
Uma área de desenho por registro apresenta o arquivo PCP completo ou um esquema
ilustrativo. Os desenhos são consultados apenas na exportação, por lote e
rastreabilidade exatos, em grupos de até 32 registros e dois downloads em paralelo.
Somente o grupo atual fica retido pelo carregador. Origens ambíguas e arquivos
indisponíveis usam o esquema; mudanças de sessão/setor interrompem a exportação.
O limite existente de 5.000 registros permanece, sem truncamento de resultados.

Verificação: 87 testes do modelo, serviço e interface; quatro E2E em 390 e
1.280 px, com relatório A4 baixado e etiqueta de CSV gerada; PDFs renderizados,
leitura dos três Code 128 do relatório e ausência de barras nas referências.
Os testes de navegador usam dados sintéticos e interceptam todas as chamadas
ao Supabase. Não houve migração nem ensaio de impressão física.
