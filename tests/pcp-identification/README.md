# PDF e importação PCP com código de usinagem

O formato PCP posicional usa N (índice 13) para código de usinagem/produto,
O/Y para a etiqueta física de rastreabilidade e AA para o roteiro.
Os códigos são strings: pontos, letras e zeros são preservados.

- PaiLeo, painel, painel Edi e suas réguas sem etiqueta exigem N e AA.
- A ordem explícita das etapas em AA é a autoridade, incluindo Rasgo antes de Usinagem quando assim informado. Não se acrescenta Marcenaria por faltar etiqueta.
- Gallardo, Maranelo/Maranello, Tamburato, Sorrento e Pivotante mantêm a regra especial existente.
- O identificador interno inclui lote, pedido, programa e sequência; não vira etiqueta física.
- O programa de usinagem pode se repetir. Não é usado como chave de coleta individual.
- O sistema bloqueia colisões com a identificação manual antiga, inclusive no servidor.
- O nome Rasgo é reconhecido como a etapa Canal. Rasgo Freggio mantém sua etapa específica.
- Não há atualização retroativa dos roteiros de peças já cadastradas nem reimportação automática.

O PDF da consulta usa A4 retrato, filtros completos antes da paginação,
identificação azul para usinagem e verde para rastreio. Os códigos ficam
empilhados para preservar largura física e margens. Códigos longos recebem
uma faixa mais larga; os que excedem A4 em tamanho legível bloqueiam a geração
com mensagem explícita. Campo ausente não gera um código inventado.
O cabeçalho e rodapé institucionais são compartilhados pelos exportadores web.
Relatórios sem peças mantêm seus indicadores, gráficos e colunas próprios.

O PDF também inclui material completo, cor/padrão do produto e cor da cava
quando cadastrada separadamente. A cor cadastrada tem prioridade. Valores
vazios/zero não viram cor. Em descrições PCP reconhecidas como
`MDF <padrão> [2F] <dimensões>` ou MDP equivalente, o padrão literal é
exibido com origem `(material)`. Não há inferência a partir do nome da peça;
descrição ambígua fica como `Não informada`.

## Verificação reproduzível

```sh
npm run test:unit -- --maxWorkers=2 src/lib/pcpImportContract.test.js src/lib/pcpImportIdentity.test.js src/components/promob/PcpImportTab.identification.test.jsx src/lib/exportOrderConsultation.test.js src/lib/__tests__/barcodeGenerator.test.js src/lib/orderConsultation.test.js
node tests/pcp-identification/database.mjs
node tests/pcp-identification/generate-pdf.mjs /caminho/temporario/pdf
python tests/pcp-identification/verify_pdf.py /caminho/temporario/pdf
```

O último comando requer `pypdf`, `pypdfium2`, `zxing-cpp` e `pillow` em um
ambiente temporário. Ele rasteriza os PDFs a 203 e 300 dpi e confere conteúdo
e multiplicidade dos códigos com um decodificador independente. Não usa
serviço externo nem envia dados de produção.

A RPC real capturada antes do release roda em PGlite descartável, com teste
dos seis nomes, roteiro, código com zeros, tags manuais, bloqueio de duplicação,
permissão por papel, repetição idempotente e restauração exata das funções.
As fixtures substituem apenas tabelas/dependências externas; não provam o
comportamento de todos os triggers/RLS do banco real. Os gates de publicação
são executados separadamente contra produção, somente para leitura.

O módulo mínimo configurado é 0,254 mm, a zona livre é 10 módulos por lado,
e as barras têm 12 mm. O PDF solicita impressão sem escala. Imprima em
**tamanho real / 100%**. A decodificação de um PDF rasterizado valida a
codificação e o desenho; a leitura física depende de papel, impressora,
qualidade do toner e configuração do coletor.

Referências primárias: [Zebra Code 128](https://cpws.zebra.com/cpws/docs/zpl/code_128.htm),
[BWIPP Code 128](https://github.com/bwipp/postscriptbarcode),
[Zebra quiet zones](https://docs.zebra.com/us/en/scanners/general/sm72-ig/symbologies/code-128/code-128-reduced-quiet-zone.html).
