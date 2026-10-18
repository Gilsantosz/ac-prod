> Histórico: dimensões e duração da URL desta versão foram substituídas por [Etiquetas 105 × 90 mm e sentido do papel](2026-10-18-zebra-label-print-feed.md).

# Etiquetas Zebra: formato físico 100 × 80 mm

## Correção

O gerador da Consulta de Lotes e Pedidos usava 105 × 90 mm no PDF, no SVG e nas instruções. O formato definido para a etiqueta é 100 mm de largura por 80 mm de altura. A foto enviada mostra uma impressão reduzida e girada, compatível também com papel, escala ou rotação divergentes no driver.

`pieceLabelFormat.mjs` concentra as medidas físicas usadas no PDF, no SVG, na janela de impressão, nos nomes de arquivo e na interface. Cada página contém uma etiqueta horizontal de 100 × 80 mm. O desenho foi redistribuído nessas medidas, sem transformar ou reduzir a página inteira: barras de 12 mm, módulos de 0,254 mm e áreas de silêncio permanecem iguais. Textos que não caibam continuam bloqueando a exportação completa, sem cortes silenciosos.

O PDF define `PrintScaling: None` e `PickTrayByPDFSize: true`. A impressão HTML define papel personalizado de 100 × 80 mm, margens zero, orientação da página sem rotação adicional e dimensões físicas fixas para as páginas SVG. A barra de controles fica fora da impressão. A borda ocupa 98 × 78 mm, com margem de segurança de 1 mm no papel; a reserva inferior direita para uso futuro permanece livre.

Pedido, lote, material, cor, dados reais da peça, usinagem, rastreabilidade e o contexto de setor são preservados. O fluxo de etiquetas de reposição não foi alterado.

## Configuração na Zebra

Na impressora selecionada, cadastrar papel com largura de 100 mm e altura de 80 mm. Usar escala 100% / tamanho real, margens Nenhuma e sem cabeçalhos, rodapés, ajuste à página ou rotação adicional no driver. A aplicação já entrega o formato horizontal. O navegador não pode alterar o cadastro do papel da impressora. Se um leitor de PDF ignorar as preferências do documento, selecionar essas opções manualmente.

Gerar novas etiquetas depois de atualizar a aplicação. Arquivos PDF baixados anteriormente conservam suas medidas originais.

## Validação

- 24 testes unitários do gerador, seleção de peças e apresentação passaram. Incluem dimensões de todas as páginas, preferências PDF, formato físico do SVG/CSS, ausência de rotação global, textos como dados e bloqueios de exportação ao trocar de setor.
- PDFs com 2, 1 e 200 páginas conferidos: MediaBox exata de 100 × 80 mm, sem rotação de página, sem imagens raster e uma etiqueta por registro.
- 12 verificações de leitura Code 128 nos PDFs a 203 e 300 dpi, incluindo páginas inicial, intermediária e final do lote de 200 etiquetas. Zeros iniciais preservados; sem QR Code e com a reserva inferior direita vazia.
- A janela HTML foi impressa em Chromium headless com o mesmo CSS utilizado na aplicação: 2 páginas e 1 página, sem folha vazia adicional, sem rotação e caixa física de aproximadamente 100 × 80 mm. A conversão do Chromium arredonda o MediaBox em até 0,18 mm. Seis leituras adicionais dos códigos nessas páginas a 203 e 300 dpi passaram.
- Conferência visual do PDF e da página HTML impressa, com os identificadores e as barras dentro da área de impressão.

Não houve ensaio em uma Zebra física nem alteração remota de seu driver. A validação cobre o documento gerado e a impressão do navegador.

Reprodução dos testes do gerador:

```sh
npm run test:unit -- --maxWorkers=2 src/lib/pieceLabelModel.test.js src/lib/pieceLabelPresentation.test.js src/lib/exportPieceLabels.test.js
node tests/piece-labels/generate.mjs /tmp/leoflow-labels
python tests/piece-labels/verify.py /tmp/leoflow-labels
```
