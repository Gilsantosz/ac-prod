# Validação da reconstrução — 15/11/2026

[Abrir galeria de todas as sobreposições](index.html) · [Prancha PNG](contact-sheet.png) · [Resultados completos](results.json)

Em cada imagem, preto é a tinta original, azul é a projeção ortográfica dos triângulos da malha gerada e laranja são as marcas detectadas. Os relatórios JSON guardam a região e a revisão de origem, o que entrou na malha e os parâmetros pendentes. As imagens não foram geradas por IA.

## Lateral 10139376 — 350 × 152 × 15 mm

![Malha sobre o BMP da lateral](10139376.png)

O BMP `GAV00329397A.bmp` foi conferido contra a associação de produção da peça `002920e4-9ef6-49ac-bd0e-d19c89460cf8`, lote de importação `cb9ce774-73ce-4e1c-bf92-c567a0fd9b75`, linha PCP 1610. O SHA-256 local coincide com o armazenado: `215559c13766b2a9f0be83d4aff5ff0acd8c9aaa1204f4d05631f53e8bcd96a7`.

A imagem tem 800 × 583 px. A região física é `(111,105,629,273,5)` px, em coordenadas do arquivo completo. As escalas são 0,556439 e 0,555759 mm/px. O limite visual estimado de localização é ±3,728 mm, considerando meia espessura do traço e a discretização. Isso **não é tolerância de fabricação**.

As seis marcas preservam suas posições individuais. Nesta tabela, X cresce para a direita e Y para cima, a partir do canto inferior esquerdo da peça. O desvio é contra os centros literais do CIX sob a transformação **candidata** `X=x, Y=152-y`:

| Marca | Centro raster X/Y (mm) | Centro CIX transformado (mm) | Desvio (mm) |
| --- | --- | --- | --- |
| Esquerda superior | 8,068 / 131,715 | 7,5 / 132 | 0,636 |
| Esquerda intermediária | 8,625 / 99,759 | 7,5 / 100 | 1,150 |
| Esquerda inferior | 8,068 / 36,958 | 7,5 / 37 | 0,570 |
| Direita superior | 337,480 / 131,715 | 337,5 / 132 | 0,286 |
| Direita intermediária | 337,758 / 99,759 | 337,5 / 100 | 0,354 |
| Direita inferior | 337,480 / 36,958 | 337,5 / 37 | 0,047 |

O espaçamento vertical é aproximadamente 32 e 63 mm; ele não foi distribuído uniformemente. O rasgo foi localizado em Y=13,060 mm; a linha de centro do programa transformado está em Y=13 mm, desvio 0,060 mm. O trecho raster observável vai de X=3,339 a 346,661 mm; as junções com o traço externo escondem suas extremidades. O CIX informa sobrecurso −2 a 352 mm, largura 7 mm e profundidade 6 mm. Não se usa o fim visível do traço como prova de que o rasgo é fechado.

P/A é `GAV00329397A`; Q/B é `GAV00329397B`. Os arquivos CIX/KDT locais foram lidos como texto, sem executar programas. O CIX A tem SHA `9c0ed064bc71fe701d7973832d728b6aaf150c104f2c498c357588e4cee14e9f`. Ele informa diâmetros 5/8/5 mm em cada coluna, profundidade 12,5 mm e furos cegos. O KDT tem coordenadas nativas distintas: a melhor transformação candidata é uma rotação de 180°. Ambos produzem máximo de 1,150 mm e RMS de 0,614 mm após a transformação correspondente. A comparação um a um completa está em [10139376.json](10139376.json). Os programas B não têm desenho próprio para confirmar seu referencial e não foram transferidos à face A.

**Resultado automático com o cadastro consultado:** contorno retangular extrudido a 15 mm; seis centros e um rasgo sobrepostos. Não há documento técnico validado nem referência de programa vinculada à ocorrência no banco consultado. Diâmetro, profundidade, face/referencial e condição cega/passante permanecem pendentes na leitura raster. B1 identifica a fita de bordo e não uma cavidade.

**Ensaio dimensional separado:** [imagem da lateral com operações CIX](lateral-ensaio-cix.png) e [parâmetros do ensaio](lateral-ensaio-cix.json) exercitam a malha com seis cavidades de 12,5 mm e rasgo de 7 × 6 mm, usando a transformação candidata e a condição cega do rasgo como premissas de teste. Este ensaio não é uma validação humana de produção. O [rascunho importável](lateral-cix-draft.json) mantém a revisão, a origem e as operações **pendentes**, inclusive a condição cega/passante do rasgo; ele pode ser aberto na conferência técnica existente.

## Fundo 10138495 — 2180 × 620 × 6 mm

![Malha sobre o BMP do fundo](10138495.png)

O BMP `FUN00096107A.bmp` corresponde à peça `01bbb743-1e85-4165-877b-9ed30e3b59d8`, mesmo lote de importação, linha PCP 729. SHA local/armazenado: `e52db342565152b1f35741fa74e496c9c5e402090518a119aa1697fc84ec765c`. A imagem tem 800 × 583 px; a região física tem 742,5 × 211,5 px. Escala de aproximadamente 2,936/2,931 mm/px, localização visual ±19,671 mm. O traço direito alcança o limite do BMP; essa limitação é mostrada ao operador.

**Na malha:** contorno retangular e espessura 6 mm. **Usinagens detectadas:** nenhuma. 2180/620 e o símbolo central continuam como anotações. O valor zero de desvio do retângulo nominal resulta da calibração pelas medidas PCP, não de uma medição independente de precisão zero.

O material é MDF ITAPUA EW ULTRA 2F. A aparência madeirada e a direção longitudinal usam o padrão existente e a coluna S=1 do PCP, preservando EW/ULTRA/2F. Sem amostra real autorizada cadastrada, a textura é uma aproximação visual. A inspeção de navegador incluiu a malha com essa aparência em desktop e viewport móvel.

![Fundo com aparência madeirada no navegador](fundo-madeirado-desktop.png)

[Vista do fundo em viewport móvel](fundo-madeirado-mobile.png) · [Conferência da lateral em viewport móvel](lateral-conferencia-mobile.png)

## Casos dimensionais independentes

As fixtures têm 200 × 120 × 18 mm e foram rasterizadas independentemente em 2 px/mm, com traço de 3 px e margem de 35 px. A maioria tem 470 × 310 px; a girada tem 310 × 470 px. Incerteza visual estimada ±1,347 a ±1,350 mm. O desvio de contorno é a distância simétrica amostrada entre o perímetro reconstruído e a referência dimensional, incluindo os interiores dos segmentos, com 20 amostras por segmento. Centros foram associados um a um.

| Caso / sobreposição | Desvio máximo de contorno (mm) | Aplicado na malha | Pendente da leitura raster |
| --- | ---: | --- | --- |
| [Curva R20](curva.png) | 0,327 | Contorno curvo estimado + 18 mm | Raio de fabricação; raio explícito R20 também é testado separadamente na geometria |
| [Peça em L](em-l.png) | 0,843 | Perímetro em L | Nenhuma operação interna |
| [Rasgo aberto](rasgo-aberto.png) | 0,000 do perímetro externo | Rasgo 8 mm, de X=0 a 110, passante, na referência da fixture | Face, profundidade e condição da marca raster |
| [Entalhe aberto no perímetro](entalhe-perimetro.png) | 0,758 | Entalhe integrado à extrusão; fundo reto preservado | Nenhuma operação interna |
| [Vinco](vinco.png) | 0,000 | Seção V, largura 4 mm, profundidade 2 mm, por referência da fixture | Traço isolado continua sem provar seção/profundidade |
| [Rasgo diagonal arredondado](rasgo-diagonal.png) | 0,000 do perímetro externo | Largura 10 mm, profundidade 5 mm; extremos circulares e orientação do trajeto | Perfil interno detectado, parâmetros técnicos pendentes no raster |
| [Rebaixo](rebaixo.png) | 0,000 do perímetro externo | Cavidade retangular 60 × 30 mm, fundo a 4 mm | Face, profundidade e condição cega/passante |
| [Furo cego e passante](cego-passante.png) | 0,000 | Ø8 × 6 mm cego; Ø10 × 18 mm passante | Marca raster não fornece diâmetro/profundidade |
| [Desenho girado 90°](girada.png) | 0,000 | Contorno rotacionado/calibrado | Dois centros estimados |
| [Peça parecida A](parecida-a.png) | 0,000 | Contorno | Centros (40,50) e (150,80) |
| [Peça parecida B](parecida-b.png) | 0,000 | Contorno | Centros (60,55) e (150,90) |

Os centros das quatro fixtures com círculos coincidem à precisão numérica com a referência porque foram rasterizados em centros inteiros de pixels. A resolução continua limitada a 0,5 mm/px: o erro numérico praticamente zero não prova essa precisão em um desenho real. Os testes de raio/fundo por ray casting verificam ausência de material no passante, fundo do cego e declive/fundo do vinco nas faces A e B. Há também raio planar explícito R20 e arredondamento R2 ao longo da espessura.

## Verificações executadas

- 166 testes em 16 arquivos: reconstrução, booleanos, referências, transformações, material/veio, leitura do PCP, editor e consulta paginada.
- 72 verificações da consulta e suas fontes, além de 13 testes do pipeline de imagens PCP.
- Teste PostgreSQL local com PGlite: vínculo P/Q exato, revisão corrente, lote, setor, autorização, linha ambígua, remoção de preview privado e rollback.
- Chromium desktop 1440 px e celular 390 px, nas consultas com e sem paginação: dois BMPs reais, abertura somente na aba 3D, sobreposição da malha, seis marcas, A/B, cache, canvas estável após OCR, ausência de escrita, cabeçalho de setor e fechamento ao trocar setor. Backend e autenticação interceptados; nenhum dado de produção alterado.
- Lint, verificação de tipos e compilação de produção. Evidências de execução ficam nos logs locais; resultados são deste checkout e destas fixtures.

## Reproduzir

```sh
node scripts/validate-piece-drawing.mjs /tmp/piece-drawing-report
node scripts/render-piece-drawing-report.mjs /tmp/piece-drawing-report
node tests/piece-drawing/database.mjs
```

Para incluir a auditoria de programas locais no relatório, passe o JSON gerado por `scripts/audit-piece-fidelity-sources.mjs` como terceiro argumento do primeiro comando. Esse JSON não é necessário para os casos raster/sintéticos. O teste E2E suporta a consulta com `VITE_CONSULTATION_PAGING_V2` ligada ou desligada; todas as chamadas Supabase são interceptadas pela fixture.
