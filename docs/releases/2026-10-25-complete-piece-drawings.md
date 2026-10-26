# Desenhos completos e etiquetas sem moldura

A visualização da peça e o PDF recortavam o desenho pela posição do contorno
retangular reconhecido. A margem fixa abaixo desse contorno podia apagar a
legenda ou cortar suas letras. O traçado agora preserva todos os pixels de tinta
do arquivo original, incluindo nomes de material, legendas B1, cotas e símbolos.
A detecção de bordas e a contabilização de metros continuam usando a análise
existente; o limite do contorno não define o limite visual da imagem.

Nos detalhes, o desenho acompanha a proporção original, sem a moldura interna.
A descrição da peça quebra linhas abaixo dele. “Ampliar desenho” abre a mesma
imagem completa em uma janela adaptada à tela, inclusive no celular. O esquema
dimensional de contingência continua identificado como desenho não oficial.

O PDF remove a moldura externa e os divisores decorativos. O desenho vetorial
ganha uma coluna de 28 mm e até 30,5 mm de altura com dois programas de usinagem,
ou 47 mm com um programa. Permanecem os papéis de 105 × 90 e 90 × 105 mm, a
escala física, as margens de corte, as áreas de silêncio, os módulos e a altura
dos códigos de barras. Não são inventadas legendas ausentes do arquivo original.

Validação reproduzível:

```sh
node --test tests/pcp-images/diagrams.test.mjs
npx vitest run src/lib/exportPieceLabels.test.js src/components/consultation/PieceDrawingPreview.test.jsx src/pages/OrderConsultation.documents.test.jsx src/lib/exportReplacementLabels.test.js
node tests/piece-labels/generate-complete-drawings.mjs /tmp/leoflow-desenhos
python tests/piece-labels/verify-complete-drawings.py /tmp/leoflow-desenhos
```

Os quatro BMPs de referência mantiveram todos os pixels de tinta, inclusive
as linhas inferiores. O caso adicional exercita uma legenda atravessada pelo
recorte antigo e outra totalmente abaixo dele. Os PDFs de cinco etiquetas nos
dois sentidos foram renderizados a 203 e 300 dpi: 20 verificações de margens,
formato físico e leitura de todos os Code 128 passaram. O E2E usa somente dados
sintéticos, intercepta as chamadas ao Supabase e confere a imagem completa e a
ampliação em 390 e 1.280 px. Não foi realizada impressão física.

Não há migração nem alteração dos arquivos armazenados, das permissões ou do
fluxo de confirmação de emissão. A correção entra ao atualizar a aplicação e
gerar novamente o PDF; arquivos PDF já abertos permanecem com o desenho anterior.

O cabeçalho das etiquetas foi reorganizado em três blocos: Pedido, Lote e
data/hora com a numeração da etiqueta. “Seq. PCP” e seu valor deixam de ser
impressos. O espaço do pedido passou de 25 para 36 mm, com fonte inicial de
18,5 pt; o lote usa 28 mm, com fonte inicial de 17,5 pt. O mesmo cabeçalho é
usado nas etiquetas originais, de reposição e de referência do CSV.
