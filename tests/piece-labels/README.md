# Etiquetas vetoriais de 100 × 80 mm

O botão **Etiquetas 100 × 80 mm** na Consulta de Lotes e Pedidos respeita os filtros da composição original. O usuário escolhe um intervalo de até 200 registros por PDF, inclusive além da página exibida. Uma página de 100 × 80 mm é gerada por registro, sem multiplicar ou inventar identificadores físicos quando a quantidade for maior que um. Etiquetas de reposição continuam no fluxo próprio de Reposição, que registra via e motivo obrigatório de reimpressão; o gerador da consulta não contorna essa auditoria. Os relatórios de consulta de reposições permanecem disponíveis.

Pedido e Lote aparecem em negrito. A etiqueta preserva cliente de cada pedido, ambiente, descrição, material, cor/padrão, cor da cava quando disponível, medidas reais da peça, quantidade, módulo, sequência e ID de origem PCP, roteiro atual, data, hora e observações de bloqueio/reposição. A informação de chapa e suas medidas não são impressas. Os títulos dos campos ficam em fonte normal e apenas seus valores em negrito. A origem PCP é consultada por lote de importação + identificação física, em blocos de 100, apenas ao exportar. Código de usinagem não é usado como chave única.

O desenho é um esquema dimensional proporcional às medidas reais; não substitui o desenho técnico. Bordas e veio só são indicados quando cadastrados. Caminhos BMP locais no arquivo PCP não fornecem uma imagem acessível ao servidor e não são lidos do computador do usuário. Medidas no texto da chapa nunca substituem as da peça.

A impressão reúne cor e cava quando forem iguais e omite a linha de chapa/matéria-prima, inclusive suas dimensões. Remove da descrição somente palavras de material/cor e grupos de duas ou três medidas que coincidam com os campos dedicados. Medidas divergentes, grupos com dimensões adicionais e referências não reconhecidas permanecem. A descrição e a matéria-prima originais permanecem no cadastro e no modelo de dados, sem alterações.

Existem apenas **dois códigos de barras**: usinagem e rastreabilidade. O esquema usa uma área proporcional de até 26 × 31 mm. A área inferior direita fica livre para uma definição futura; não existe código de barras de lote. Peças sem etiqueta de rastreio mantêm seu identificador interno por escrito, sem convertê-lo em uma etiqueta física.

Não há QR Code na etiqueta. Code 128 mantém módulos de 0,254 mm, margens de 10 módulos e barras de 12 mm. A validação rejeita dados que não caibam com legibilidade; não comprime barras nem corta dados.

Texto, esquema e barras são vetoriais. A etiqueta não imprime logomarca no cabeçalho. `PrintScaling: None` pede ao visualizador que não aplique escala; `PickTrayByPDFSize` pede a seleção do papel pelo tamanho real do PDF. PDF, SVG e CSS usam `pieceLabelFormat.mjs` como fonte única das medidas. Imprimir em papel **100 × 80 mm**, **tamanho real / 100%**, sem cabeçalhos/rodapés nem ajuste à página. No driver Zebra, cadastre largura de 100 mm e altura de 80 mm, sem rotação adicional: a aplicação já gera a página horizontal. O navegador não pode alterar o tamanho cadastrado no driver. Isso não substitui a calibração e o ensaio de uma impressora/coletor físicos.

**Imprimir etiquetas** abre o PDF vetorial em uma nova aba, com uma página de **10 × 8 cm (100 × 80 mm)** por registro. O usuário usa o botão Imprimir do visualizador de PDF e escolhe a Zebra com **Tamanho real / 100%** e papel de 10 × 8 cm. A aplicação não chama a impressão HTML nem imprime automaticamente. A aba é reservada durante o clique para evitar o bloqueio de pop-ups após a consulta das origens. Se a abertura for bloqueada, a aba for fechada ou a geração falhar, informa o erro sem converter a ação em download. **Baixar etiquetas** usa o mesmo gerador PDF e salva o arquivo. O contexto do setor é conferido após a leitura das origens e após a geração, antes de expor o PDF. A URL temporária é liberada após um minuto ou imediatamente em caso de falha na navegação.

```sh
npm run test:unit -- --maxWorkers=2 src/lib/pieceLabelModel.test.js src/lib/exportPieceLabels.test.js src/pages/OrderConsultation.test.jsx
node --experimental-vm-modules tests/order-consultation/check.mjs
node tests/piece-labels/generate.mjs /tmp/leoflow-labels
python tests/piece-labels/verify.py /tmp/leoflow-labels
```

O verificador usa `pypdf`, `pypdfium2`, `Pillow` e `zxing-cpp`. Confere todas as páginas de cada exemplo pequeno e a primeira, centésima e última do arquivo com 200 etiquetas a 203 e 300 dpi. Confere a ausência de QR Code, a área inferior direita livre, os códigos Code 128 com zeros iniciais, a ausência de código de barras de lote, as dimensões e a ausência de imagens raster.
