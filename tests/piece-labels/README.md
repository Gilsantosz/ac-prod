# Etiquetas vetoriais de 105 × 90 mm

O botão **Etiquetas 105 × 90 mm** na Consulta de Lotes e Pedidos respeita os filtros da composição original. O usuário escolhe um intervalo de até 200 registros por PDF, inclusive além da página exibida. Uma página de 105 × 90 mm é gerada por registro, sem multiplicar ou inventar identificadores físicos quando a quantidade for maior que um. Etiquetas de reposição continuam no fluxo próprio de Reposição, que registra via e motivo obrigatório de reimpressão; o gerador da consulta não contorna essa auditoria. Os relatórios de consulta de reposições permanecem disponíveis.

Pedido e Lote aparecem em negrito. A etiqueta preserva cliente de cada pedido, ambiente, descrição, material, cor/padrão, cor da cava quando disponível, medidas reais da peça, quantidade, módulo, sequência e ID de origem PCP, roteiro atual, data, hora e observações de bloqueio/reposição. A informação de chapa e suas medidas não são impressas; a matéria-prima original permanece no QR. A origem PCP é consultada por lote de importação + identificação física, em blocos de 100, apenas ao exportar. Código de usinagem não é usado como chave única.

O desenho é um esquema dimensional proporcional às medidas reais; não substitui o desenho técnico. Bordas e veio só são indicados quando cadastrados. Caminhos BMP locais no arquivo PCP não fornecem uma imagem acessível ao servidor e não são lidos do computador do usuário. Medidas no texto da chapa nunca substituem as da peça.

A impressão reúne cor e cava quando forem iguais e omite a linha de chapa/matéria-prima, inclusive suas dimensões. Remove da descrição somente palavras de material/cor e grupos de duas ou três medidas que coincidam com os campos dedicados. Medidas divergentes, grupos com dimensões adicionais e referências não reconhecidas permanecem. A descrição e a matéria-prima originais continuam completas no QR, sem alterar o cadastro.

Existem apenas **dois códigos de barras**: usinagem e rastreabilidade. A faixa à direita entre o esquema e o QR fica livre para uma definição futura; não existe código de barras de lote. Peças sem etiqueta de rastreio mantêm seu identificador interno por escrito e no QR, sem convertê-lo em uma etiqueta física.

O QR contém JSON UTF-8 de todos os dados da etiqueta, inclusive usinagem, rastreabilidade e número do lote. Não depende de um link ou serviço externo. Sua matriz é desenhada com retângulos vetoriais, correção M, margem de quatro módulos e módulo mínimo de 0,254 mm. Code 128 mantém módulos de 0,254 mm, margens de 10 módulos e barras de 12 mm. A validação rejeita dados que não caibam com legibilidade; não comprime barras nem corta dados.

Texto, esquema, QR e barras são vetoriais. A etiqueta não imprime logomarca no cabeçalho. `PrintScaling: None` pede ao visualizador que não aplique escala. Imprimir em papel **105 × 90 mm**, **tamanho real / 100%**, sem cabeçalhos/rodapés nem ajuste à página. Isso não substitui a calibração e o ensaio de uma impressora/coletor físicos.

**Imprimir etiquetas** abre uma janela HTML com as mesmas páginas em SVG vetorial e chama o diálogo de impressão do navegador para escolher a impressora. Não depende do visualizador de PDF e não baixa arquivo. Se a janela estiver bloqueada ou for fechada, informa o erro sem converter a ação em download. **Baixar etiquetas** continua gerando o PDF. O contexto do setor é conferido novamente antes de cada solicitação de impressão, inclusive pelo botão da janela de prévia.

```sh
npm run test:unit -- --maxWorkers=2 src/lib/pieceLabelModel.test.js src/lib/exportPieceLabels.test.js src/pages/OrderConsultation.test.jsx
node --experimental-vm-modules tests/order-consultation/check.mjs
node tests/piece-labels/generate.mjs /tmp/leoflow-labels
python tests/piece-labels/verify.py /tmp/leoflow-labels
```

O verificador usa `pypdf`, `pypdfium2`, `Pillow` e `zxing-cpp`. Confere todas as páginas de cada exemplo pequeno e a primeira, centésima e última do arquivo com 200 etiquetas a 203 e 300 dpi. Compara todos os campos decodificados do QR, os códigos Code 128 com zeros iniciais, a ausência de código de barras de lote, as dimensões e a ausência de imagens raster.
