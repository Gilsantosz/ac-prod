# Etiquetas 105 × 90 mm e sentido do papel na Zebra

A consulta entregava PDF de 100 × 80 mm, divergente da medida 105 × 90 mm solicitada para a etiqueta. A medida física foi restaurada e o espaço distribuído para texto, desenho e códigos de barras. O fluxo **Imprimir etiquetas** continua abrindo o PDF vetorial em nova aba, sem download automático, para seleção da impressora no visualizador.

Cada registro selecionado vira uma página. A seleção pode conter uma peça, um intervalo ou peças específicas, com até 200 etiquetas por PDF. O papel tem dois perfis explícitos: **105 mm de largura × 90 mm de avanço**, padrão, ou **90 mm de largura × 105 mm de avanço**, quando o rolo está orientado pelo outro lado. O segundo gira toda a arte 90 graus na matriz do conteúdo; não reduz as barras nem depende de `/Rotate` ou da rotação automática do driver. O tamanho da página acompanha o perfil escolhido em todas as páginas do PDF.

O PDF declara versão 1.7 no catálogo e solicita `PrintScaling: None`, `PickTrayByPDFSize: true`, `PrintArea: MediaBox`, `PrintClip: MediaBox`, `Duplex: Simplex` e `NumCopies: 1`. Isso informa o papel real e evita impor A4. Essas preferências são solicitações ao leitor: não dão ao navegador acesso ao cadastro de papel ou ao sensor do rolo. A aplicação não afirma detectar ou calibrar impressoras automaticamente.

Na Zebra, selecionar o mesmo papel do perfil escolhido e imprimir em **Tamanho real / 100%**, uma página por etiqueta, sem ajustar à folha nem girar novamente. Se a prévia ainda mostrar redução, conferir o cadastro do papel no driver e se o leitor está aplicando “Ajustar”. O nome da dimensão da peça não determina o sentido de avanço do papel: o seletor refere-se apenas ao rolo da impressora.

A arte permanece dentro de margens de cerca de 2 mm e seu limite direito é 103 mm, adequado à largura de impressão de 104 mm comum em modelos Zebra de quatro polegadas. Não há compressão global para acomodar a largura. Barras Code 128 vetoriais preservam módulo de 0,254 mm, silêncio mínimo de 10 módulos e altura de 12 mm. Texto, pedido e lote em destaque, valores em negrito com títulos normais, cliente, ambiente, medidas reais, material, cor, módulo, roteiro, sequência, data e hora permanecem. Não voltam logomarca, QR Code, código do lote ou dados da chapa.

O desenho usa o arquivo PCP efetivamente vinculado à peça quando disponível; na ausência dele, um esquema proporcional deriva das dimensões cadastradas. Não cria desenho industrial detalhado a partir da descrição. A reserva inferior direita continua livre para código futuro.

A URL do PDF deixa de expirar após 60 segundos, evitando invalidar a leitura durante seleção e impressão de lotes grandes. É liberada ao fechar a aba do PDF, ou imediatamente se a navegação falhar. A página que gerou o PDF precisa permanecer carregada até a impressão concluir, pois o próprio navegador libera URLs de objeto ao descarregá-la.

A validação automatizada cobre páginas físicas de 105 × 90 e 90 × 105 mm, 1, 2, 7 e 200 etiquetas, ausência de rotação de página e de imagens raster, preferências de impressão e leitura dos códigos nas renderizações de 203 e 300 dpi. A validação do arquivo não substitui o teste final na Zebra física; nenhum driver ou tamanho de papel do computador foi alterado remotamente.

## Equipamentos informados: GC420 / ZD230 / ZD220, leitor DS22 e Windows

As fichas oficiais distinguem a largura imprimível da largura do rolo aceito:

| Impressora | Resolução | Largura máxima de impressão | Largura da mídia |
|---|---:|---:|---:|
| GC420d / GC420t | 203 dpi, 8 pontos/mm | 104 mm | 25,4–108 mm |
| ZD230 | 203 dpi, 8 pontos/mm | 104 mm | 25,4–112 mm |
| ZD220 | 203 dpi, 8 pontos/mm | 104 mm | 25,4–112 mm |

Fontes: [especificação GC420d/t](https://medialibrary.zebra.com/content/dam/zebra_new_ia/en-us/solutions-verticals/product/Printers/Desktop%20Printers/G-Series%20GC%20Desktop%20Printers/GENERAL/documents/gc20d-t-tech-specs.pdf), [ZD230](https://www.zebra.com/gb/en/products/spec-sheets/printers/desktop/zd230.html), [ZD220](https://www.zebra.com/content/dam/zebra_dam/en/tech-specs/zd220-tech-specs-en-us.pdf). A variante ZD230TA não foi presumida. Os 105 mm são a medida da etiqueta; a arte fica dentro da região imprimível, com margem. A largura total do suporte do rolo também precisa respeitar o limite do modelo.

O nome abreviado “DS22” foi informado pelo usuário. A família DS2200, que inclui DS2208/DS2278, suporta Code 128, com resolução mínima declarada de 4 mil. Os códigos produzidos usam módulos de 10 mil; essa compatibilidade de simbologia não comprova a leitura de uma impressão física com densidade, mídia ou escala incorretas. Não houve identificação remota nem alteração da configuração do leitor. [Ficha oficial DS2200](https://www.zebra.com/br/pt/products/spec-sheets/scanners/general-purpose-scanners/handheld/ds2200-series.html).

## Procedimento no computador Windows

1. Em **Painel de Controle → Dispositivos e Impressoras**, abrir **Preferências de impressão** da fila Zebra correspondente ao modelo real. Conferir o modelo e a resolução de 203 dpi. Para a GC420, a Zebra indica ZDesigner v5; para a série ZD200 há orientação atual de v10. Não usar uma fila de 300 dpi para estes equipamentos de 203 dpi. Não foi instalado ou substituído driver durante esta entrega. [GC420 e driver v5](https://www.zebra.com/ap/en/support-downloads/printers/desktop/gc420d.html), [orientação oficial para PDF na série ZD200](https://support.zebra.com/article/000027637).
2. No cadastro de papel/etiqueta do driver — **Page Setup** ou **Options**, conforme a versão — selecionar milímetros e cadastrar largura e altura/avanço correspondentes ao rolo: **105 × 90 mm** ou **90 × 105 mm**. Selecionar no LeoFlow o mesmo sentido. A orientação deve acompanhar a página escolhida; não aplicar rotação adicional, imagem espelhada ou inversão. O arquivo já contém o giro necessário no perfil de 90 mm. Os nomes das abas variam com a versão do driver. [Configuração ZDesigner v10/v8](https://support.zebra.com/article/000021634), [orientação de impressão na Zebra](https://support.zebra.com/article/000016059).
3. No LeoFlow, marcar as peças desejadas ou selecionar todos os resultados do filtro e abrir **Imprimir etiquetas selecionadas**. Um PDF de N páginas contém N etiquetas diferentes. Manter **uma cópia** no diálogo: aumentar “Cópias” repete o documento inteiro.
4. No visualizador PDF, selecionar a fila Zebra e o papel cadastrado, **Tamanho real / 100%**, uma página por folha e orientação correspondente ao PDF; desabilitar **Ajustar**, redução para caber e rotação automática adicional. No Acrobat, **Actual size** preserva a escala; a seleção de papel pelo tamanho do PDF apenas usa o cadastro já oferecido pelo driver. [Adobe: tamanho de página na impressão](https://helpx.adobe.com/ee/acrobat/desktop/print-documents/set-up-and-print-pdfs/page-size.html).
5. Conferir uma etiqueta antes da sequência: dimensões físicas da arte e leitura dos dois códigos no DS22. Se a impressora avançar uma etiqueta por vez e o problema for somente tamanho/giro, corrigir papel/escala/orientação. Só se houver salto de etiquetas ou falha de avanço, conferir mídia com intervalo (**gap/notch**) e calibrar conforme o manual do modelo. Não executar restauração de fábrica como solução genérica de escala. [Manual GC420d](https://www.zebra.com/content/dam/support-dam/en/documentation/unrestricted/guide/product/gc420d-ug-en.pdf), [manual da série ZD200](https://docs.zebra.com/us/en/printers/desktop/zd200-series-thermal-transfer-desktop-printer-user-guide/t-gk420d-ug-manual-calibration.html).

O PDF contém o tamanho físico e as preferências apropriadas para a seleção de papel; o site não lê o sensor do rolo, não cria automaticamente um tamanho no driver e não confirma a conclusão física do trabalho. A comprovação desta entrega cobre o arquivo, a seleção e a renderização em 203/300 dpi. A impressão e leitura reais na GC420, ZD230, ZD220 e DS22 permanecem **não verificadas fisicamente**.
