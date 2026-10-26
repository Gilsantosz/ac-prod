# Consulta móvel: busca visível por medidas

Na página **Localizar peça**, comprimento, largura e espessura em milímetros ficam visíveis antes do botão Consultar. A busca aceita uma ou mais medidas, sem exigir código, lote ou pedido. Os campos usam o teclado decimal do celular, aceitam vírgula nos decimais e permitem enviar a consulta pelo Enter do teclado.

Lote, pedido, cliente e os demais recortes continuam disponíveis em **Outros filtros** e combinam-se com as medidas. Digitar não dispara consultas; Consultar realiza a leitura paginada existente do setor selecionado.

O resultado apresenta as medidas usadas na última busca, a descrição da peça, pedido, lote, códigos, cliente, material e cor. Um resultado único abre os detalhes para conferência; várias peças continuam disponíveis para seleção. Editar os campos após buscar não altera o resumo nem os filtros da paginação anterior até uma nova consulta.

A busca usa os filtros numéricos exatos já implementados em `search_mobile_pieces_v1`, inclusive o aviso de face com eixos invertidos. A consulta geral de códigos mantém sua interpretação literal e os zeros iniciais. Sem migração, novo endpoint, mudança de acesso, coleta ou alteração dos registros de produção.

## Validação

- 52 testes de interface, serviço e reconhecimento: medidas visíveis, consulta somente por dimensões com Enter, campo isolado, decimal com vírgula, apresentação da peça/pedido/lote, filtro inválido, paginação e regressões de leitura, salvamento e confirmação.
- 105 verificações PostgreSQL isoladas do contrato original, com as funções reais de autorização e RLS.
- 107 verificações PostgreSQL isoladas da interpretação de referências, preservando respostas completas e limites numéricos.
- ESLint da página alterada: sem erros.
