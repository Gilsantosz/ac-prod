# Fontes técnicas, raster e arquivos de referência

Os parsers são leitores de dados. Não executam CNC, macros, fórmulas, comandos, scripts ou aplicativos. A saída de uma importação é proposta pendente, inclusive quando o arquivo declara validação própria. Face, origem e transformação para a peça continuam sujeitas à conferência do responsável.

## Formatos efetivamente interpretados

- BMP monocromático sem compressão, com o tamanho declarado correspondente ao arquivo completo. O processador compartilha o decoder existente do PCP. Localiza o centro do traço do contorno retangular, calibra pelas três dimensões estruturadas e retorna marcas como anotações. Não transforma diâmetro gráfico de símbolo ou espessura de linha em medida de ferramenta.
- PNG, JPEG e WebP usam o decoder de imagem existente quando `createImageBitmap` e Canvas estão disponíveis. Ambientes sem esse decoder retornam incompatibilidade explícita e preservam o arquivo. A análise usa os mesmos limites de quatro milhões de pixels.
- XML com raiz `KDTPanelFormat`, dimensões `PanelLength/PanelWidth/PanelThickness` e operações literais `Vertical Hole` (`TypeNo=1`, uma ocorrência, intervalos zero) ou `Line` (`TypeNo=3`, habilitada e sem compensação). Outros ciclos ou parâmetros são pendências. Referências de bordo no contorno são preservadas como códigos, sem inferir espessura ou material da fita.
- CIX `CID3 REL=5.0`, dimensões `LPX/LPY/LPZ`, `BV` literal sem repetição, transformações extras ou deslocamento Z, e `CUT_X/CUT_Y` sem compensação. `SIDE` e `CRN` são preservados no referencial nativo; não são convertidos automaticamente em A/B. Não há suporte geral a CIX, VB, ROUT/GEO, fórmulas, ciclos, macros arbitrários ou ferramentas customizadas.
- JSON `format: "leoflow-piece-reference"`, `version: 1`, `units: "mm"`, `dimensions_mm: [C,L,E]` e `operations`. O formato serve ao cadastro/importação conferida. Cada operação usa `type`, `face`, `x`, `y`, `diameter`, `width`, `depth`, `path`, `through`, `angle` e `end_style` quando documentados. Campos desconhecidos permanecem desconhecidos. Os campos `confirmed` e `state` recebidos não conferem validação.

BPP, MPR, SCX e PGM encontrados no acervo ficam explicitamente incompatíveis até receberem parser de dialeto/máquina específico. O PGM observado contém um BMP de 1×1 embutido no início. Ele não é tratado como imagem ou como geometria apenas porque começa pelos bytes BM. FDT/CutList são fontes de corte e metadados, não são assumidos como programas de usinagem.

## Evidência dos dois exemplos

`source-audit.json` contém números e hashes sanitizados, sem nomes de clientes, códigos de ocorrência ou nomes industriais de arquivos. Foi gerado com o CSV fornecido, cujo hash está registrado, e com os desenhos originais selecionados pela referência exata da coluna X.

O exemplo de lateral mantém 350 × 152 × 15 mm. O raster fornece seis marcas circulares e um conjunto de linhas de rasgo. As posições relativas de Y preservam os intervalos distintos. A fonte técnica correspondente traz diâmetros 5/8/5 mm por coluna, profundidade 12,5 mm e rasgo de largura 7 mm/profundidade 6 mm. Esses valores vieram dos arquivos técnicos, nunca do tamanho dos círculos impressos. A face oposta tem uma referência independente com duas operações; ela não é fundida à face desenhada.

Os programas de máquinas distintas apresentam convenções diferentes. A comparação do conjunto de centros dá residual visual máximo de aproximadamente 1,15 mm entre raster e CIX na transformação identidade, e entre raster e KDT na candidata de reflexão X. Isso é evidência para revisão, não aprovação de uma convenção de máquina. A incerteza conservadora da localização no raster é aproximadamente 3,34 mm, limitada pelo traço do contorno. Esse número não é tolerância de fabricação e não substitui coordenadas e tolerâncias técnicas. Nenhuma reflexão é selecionada automaticamente.

O exemplo de fundo mantém 2180 × 620 × 6 mm. O desenho consultado não gerou marcas de usinagem. Como o contorno toca a borda direita da imagem, a calibração raster foi recusada. Isso não impede a geometria individual baseada nas medidas estruturadas. Nenhuma operação da lateral é transferida ao fundo.

Os XML CutList vinculados à referência exata dos desenhos possuem `Part.Grain` 0 e 1 nos dois exemplos, e há `TIPOVENA` em FDT. A semântica desses valores e sua orientação ainda dependem de documentação/conferência do exportador. Eles ficam registrados como candidatos. Não foi assumido que a coluna S do CSV define veio, nem que o nome de um padrão define sua direção.

## Arquivos ZIP e caminhos

`expandReferenceSelection` expande referências em memória, mantendo o caminho relativo e os sufixos A/B. Os limites são 2.000 arquivos por ZIP, 20.000 na seleção, 20 MB por arquivo e 256 MB acumulados. A expansão real é limitada por fluxo, além da conferência do diretório central, tamanhos e CRC. ZIP64, criptografia, arquivos divididos, métodos de compressão desconhecidos, travessia de diretórios, executáveis e ZIP aninhado são rejeitados. Nomes duplicados no mesmo caminho são ambíguos; nomes iguais em pastas distintas são preservados.

Os diretórios da máquina são entrada autorizada pelo usuário. Eles não são acessados pelo servidor nem são dependência para outro computador abrir os dados persistidos. O leitor ZIP não extrai arquivos para o sistema de arquivos.

## Repetir a auditoria local

`node scripts/audit-piece-fidelity-sources.mjs caminho/do/plano.csv pasta/imagens pasta/usinagens etiqueta1,etiqueta2`

O script só lê o CSV, os desenhos exatos e os membros correspondentes dos ZIP. Usa Python padrão para leitura limitada dos ZIP na auditoria local; os programas de máquina são tratados como bytes. A saída sanitizada pode ser revisada antes de anexar ao repositório.

## Fontes primárias consultadas

[Promob — Plugin Builder XML](https://suporte.promob.com/hc/pt-br/articles/31123182340497-Builder-Plugin-Builder-XML) explica a exportação de geometria/operações e as opções de setup que controlam quais operações são exportadas. Essa documentação não confirma sozinha o referencial de cada pós-processador.

[Promob — posicionamento de entrada Flexdrill](https://suporte.promob.com/hc/en-us/articles/31116606083473-Builder-plugin-Flexdrill-612ks-and-Flexdrill-612m-Piece-power-positioning-information) mostra que posicionamento é informação específica da configuração da máquina. A confirmação interna continua necessária.

## Veio pela coluna S do CSV e aparência gerada

A coluna S (índice 18) do CSV do PCP é a trava de veio do plano de corte. No lote de referência, ela coincidiu com `Part.Grain` do CutList Biesse em 924 de 924 peças presentes nos dois arquivos, sem divergência. `Grain=1` só ocorre em materiais descritos pelo próprio exportador como "COM VEIO" e `Grain=0` em "SEM VEIO". Em todas as peças, `L` do CutList é a coluna F do CSV (diferenças apenas de arredondamento, como 785,55 × 785,60), e a chapa com veio tem o veio no comprimento de 2750 mm.

`src/lib/pieceCutPlanSource.mjs` lê a linha exata da ocorrência (mesma importação e mesmo código físico; duas linhas são ambíguas e não são resolvidas):

- S = 1 e medidas cadastradas ainda na ordem F/G/H → veio longitudinal, ao longo de F (comprimento C).
- S = 1 com medidas trocadas → conflito, sem direção.
- S = 0 em padrão madeirado → veio livre (o otimizador pode girar a peça); direção real não definida.
- S = 0 em padrão liso → sem veio.

Esse veio tem estado `source` (vindo do arquivo). Um veio conferido pelo responsável (`validated`) sempre prevalece. Não há gravação em `production_pieces`: o valor é lido da linha original em `pcp_import_rows` ao abrir o 3D.

A aparência segue esta prioridade: amostra autorizada cadastrada no catálogo de materiais (validada) → superfície gerada a partir do padrão do CSV, com a cor do catálogo Duratex quando o padrão consta nele.

### Paleta do catálogo Duratex

`src/lib/duratexCatalogPalette.mjs` contém 71 padrões do Catálogo digital Duratex 2026 fornecido pela empresa. Para cada amostra foram medidos a cor média e os tons do veio (percentis 12 e 88 de luminância), a linha do produto e a página de origem. A superfície (madeirado ou liso) vem da própria amostra: o madeirado varia muito através do veio e pouco ao longo dele. A direção do veio nunca vem do catálogo, e sim da coluna S do CSV. O nome do material no CSV é associado ao nome mais longo do catálogo (por exemplo, "GIANDUIA PURO" antes de "GIANDUIA"). Padrões fora do catálogo usam uma aproximação identificada na interface. O próprio catálogo avisa que a cor na tela pode variar; não há promessa de correspondência física.

Para atualizar quando sair um catálogo novo: `python3 scripts/extract-duratex-palette.py CATALOGO.pdf` (requer poppler). O script só lê o PDF; revise nomes e superfícies antes do commit. A superfície gerada (`src/lib/pieceSurfaceTexture.mjs`) é determinística, contínua entre ladrilhos e tem escala física (ladrilho de 1200 mm, ~1,17 mm/pixel). As cores da paleta por padrão são aproximações digitais e aparecem identificadas como tal na interface. Para fidelidade de cor, cadastre a imagem oficial do fabricante (por exemplo, ConectaBIM Duratex, conforme os termos de uso da conta da empresa) em `materiais_texturas` e associe-a ao material; todas as ocorrências desse material passam a usá-la.

Operações lidas de programas (KDT/CIX) ainda pendentes de conferência aparecem em tamanho real como contorno laranja ("prévia"), sem escavar o sólido. Só operações validadas viram cavidades.

## Vista opcional da peça no módulo (montagem estimada)

O módulo é identificado pela mesma importação + pedido (coluna AC) + identificador do item Promob (coluna AF). No lote de referência, isso agrupa, por exemplo, as 10 peças de um armário de cozinha e as 17 de um gaveteiro com 2 gavetas. A leitura é limitada (até 300 registros), usa o índice por importação e levou cerca de 3 ms em produção.

O CSV não contém coordenadas de montagem. `src/lib/moduleAssemblyEstimate.mjs` estima as posições pela função de cada peça (nome: laterais, bases, fundo, prateleiras, travessas, portas, peças de gaveta) e pelas próprias medidas. A caixa do módulo vem das laterais (altura F, profundidade G) e das bases (largura F + 2 espessuras). As gavetas são montadas a partir das peças do mesmo tipo e empilhadas. Peças sem função reconhecida ficam ao lado do módulo, marcadas "sem posição estimada".

A vista é opcional ("Ver a peça no módulo"), interna e só é carregada quando ligada. Ela exibe a peça consultada em destaque, com as demais transparentes. Ela não substitui a montagem validada, não aparece no guia externo do cliente/montador e é sempre rotulada como estimada.

## Aplicação em produção (2026-11-06)

A migration `20261105170721_piece_reference_fidelity_v2.sql` foi aplicada em produção em seis partes, porque o envio único era cancelado na confirmação. O conteúdo é o mesmo do arquivo, sem o `BEGIN`/`COMMIT` externo. No histórico do Supabase aparecem os nomes `piece_reference_fidelity_v2_p1_tables` até `piece_reference_fidelity_v2_p6_storage_guide`, mais um registro de teste `piece_reference_fidelity_v2_probe` que só executou `SELECT 1`. O rollback continua sendo `supabase/rollbacks/20261105170721_piece_reference_fidelity_v2.sql`.
