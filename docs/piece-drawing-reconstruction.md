# Reconstrução da peça a partir do original PCP

A aba **Detalhes → 3D** usa a linha do mesmo lote de importação e da mesma rastreabilidade, abre a imagem privada já associada ao PCP e reconstrói o contorno físico em milímetros. Cotas, legendas e margens não entram no tamanho da peça. Uma correção técnica validada tem prioridade sobre a leitura raster. Parâmetros ausentes continuam como marcações sobrepostas; não são substituídos por diâmetros ou profundidades arbitrários.

## Fonte, revisão e acesso

- `loadConsultationPieceDrawing` mantém a associação exata `pcp_import_batch_id + traceability_code`; mais de uma linha é ambiguidade. A coluna X identifica o desenho. A seleção do PCP agora preserva `id`, `row_hash` e `row_number`.
- `DESENHO_REVISAO` registra imagem, SHA-256, caminho imutável, data e lote. O vetor é uma representação sem perdas dos pixels de tinta; `origin` registra o deslocamento do recorte em relação ao arquivo completo.
- Cada contorno ou marca preserva imagem/revisão, linha PCP, região no vetor e `original_pixel_region`. Hashes registrados são usados como identidade de revisão; o navegador não declara ter revalidado o SHA dos bytes baixados.
- `piece_drawing_sources_v1` lê somente referências **correntes e já vinculadas** à ocorrência, no mesmo setor e lote, cujo nome corresponde exatamente aos códigos P/A ou Q/B. Ela reutiliza `private.piece_technical_access_v2`; não expõe URL de Storage nem faz gravações. A migração e seu rollback estão versionados, mas não foram aplicados ao banco de produção neste trabalho.
- O conteúdo literal das referências alimenta a conferência com coordenadas, diâmetro/largura e profundidade. Código P/Q sozinho não fornece esses parâmetros. Transformações candidatas são comparadas com associação um a um entre os centros; uma marca não pode justificar dois furos.

## Coordenadas e calibração

Seja `r = (x0,y0,w,h)` a região física no raster recortado; `L,W,T` são F/G/H da linha PCP, na mesma ordem dos eixos estruturados. Para um pixel `(px,py)`, `u=(px-x0)/w` e `v=1-(py-y0)/h`.

| Rotação da imagem | X da peça | Y da peça |
| --- | --- | --- |
| 0° | `u L` | `v W` |
| 90° no raster | `(1-v) L` | `u W` |
| 180° | `(1-u) L` | `(1-v) W` |
| 270° | `v L` | `(1-u) W` |

A proporção escolhe os eixos 0°/90°; ela não prova o sentido de 180° nem a face de usinagem. O editor existente registra a transformação explícita da fonte e permite conferir uma correção de contorno. Arcos têm centro/extremidades transformados juntos; uma reflexão inverte seu sentido. A/B não são espelhadas silenciosamente.

O sólido Three.js é centrado em `(0,0,0)`. A origem de cada face e suas coordenadas locais são:

| Face | Origem 3D | Eixo local u | Eixo local v | Normal externa |
| --- | --- | --- | --- | --- |
| A | `(-L/2,-W/2,+T/2)` | +X | +Y | +Z |
| B | `(-L/2,-W/2,-T/2)` | +X | +Y | −Z |
| X− | `(-L/2,-W/2,-T/2)` | +Y | +Z | −X |
| X+ | `(+L/2,-W/2,-T/2)` | +Y | +Z | +X |
| Y− | `(-L/2,-W/2,-T/2)` | +X | +Z | −Y |
| Y+ | `(-L/2,+W/2,-T/2)` | +X | +Z | +Y |

A profundidade avança na direção oposta à normal. Nos topos X, a profundidade máxima é L; nos topos Y, W. A espessura vertical dos topos é T. Os bordos B1 seguem a mesma rotação do raster.

Conflitos F/G/H entre cadastro e linha PCP suspendem o contorno raster e exibem os valores divergentes. A proporção incompatível também é informada. Duas faixas externas são lidas pelo OCR local para confrontar cotas explícitas com o PCP; confiança insuficiente ou texto ambíguo permanece pendente. OCR não confirma medidas de fabricação e não converte letras, B1 ou setas em usinagens.

## Reconhecimento e malha

O perímetro vem do maior componente físico fechado, após compensar aproximadamente meia espessura do traço. Componentes de tamanho semelhante exigem conferência. A simplificação preserva entalhes abertos, formas em L, chanfros e curvas. Arcos estimados precisam se ajustar a **todo o segmento de origem**, incluindo seu interior: ajustar apenas vértices arredondava indevidamente o fundo reto de entalhes.

Centros de pontos/círculos são extraídos individualmente, inclusive perto da borda. Linhas paralelas e perfis internos preservam trajetos; traço simples fica como interpretação pendente. Raios explícitos podem ser mantidos como `segments` com `type: "arc"`, centro, raio, extremos e sentido no documento técnico, após conferência. Rasgos com duas extremidades usam o trajeto, largura e `end_style` confirmados. Perfis internos com três ou mais pontos definem a cavidade final.

A extrusão usa T. O booleano existente subtrai operações confirmadas; passantes deixam vazios, cegas mantêm fundo na profundidade especificada. O vinco físico suporta seção retangular ou V reto quando seção e profundidade estão conferidas. Um arredondamento ao longo da espessura exige `roundover: { radius, section: "quarter_circle", faces: "both" }` e confirmação própria. A seção circular usa 12 segmentos e permanece dentro das medidas finais. Outros perfis de seção continuam pendentes.

Se um booleano excede o limite, o contorno reconhecido é preservado, as usinagens não são declaradas aplicadas e o problema fica visível. Correções validadas suprimem somente a marca raster vinculada por `annotation_id`. A projeção ortográfica da comparação vem dos triângulos **da malha efetivamente gerada**, e não de um desenho substituto.

## Aparência e operação

O material, suas qualificações (2F, EW, ULTRA etc.), a cor, as faces cadastradas e a escala/sentido do veio usam o cadastro e o leitor existente do plano de corte. Textura cadastrada e autorizada mantém prioridade. Sem amostra cadastrada, a aparência gerada continua identificada como aproximação. A fita B1 aplica-se aos topos identificados; cavidades e cortes mostram a cor do miolo, sem receber automaticamente o acabamento da face.

Contorno, comparação de referências, booleanos e projeção trabalham em Web Worker, somente para a peça selecionada. Uma fila serial, cancelamento por tarefa e timeout de 30 s evitam processamento pesado na interface. Há limites de 4 milhões de pixels, 128 segmentos de contorno, 24 mil polígonos no booleano e oito resultados de malha por cena. OCR também é local e separado; sua conclusão não recria o canvas nem reposiciona a câmera.

O cache da reconstrução inclui conta, setor, geração, peça, hash/caminho da imagem, revisão da linha, medidas e versão do leitor. O desenho da peça aberta é reconsultado a cada 30 s; o vetor já autorizado é reaproveitado. Fechar a aba cancela as tarefas em andamento. A tela permite sobreposição, opacidade, vistas A/B e acesso à conferência técnica existente. Nenhuma dessas leituras salva uma interpretação automaticamente.

## Validação e limites observados

Ver [relatório e sobreposições por peça](validation/piece-drawing-20261115/README.md), [galeria HTML](validation/piece-drawing-20261115/index.html) e [medições JSON](validation/piece-drawing-20261115/results.json).

Os BMPs reais exercitam o vínculo original e a reconstrução; as operações dos casos dimensionais exercitam cavidades reais. Os testes de navegador usam o Chromium em 1440 e 390 px com autenticação/dados interceptados e BMPs reais. Eles não equivalem a uma sessão autenticada em produção ou a um ensaio em telefone físico.

O reconhecimento automático é destinado a desenhos técnicos de alto contraste com um contorno fechado identificável. Desenhos incompletos, múltiplas vistas sem região inequívoca, seções não suportadas, profundidades não informadas e convenções de usinagem não comprovadas continuam disponíveis como original e conferência. Os dois BMPs reais não possuem documento técnico validado nem programas vinculados no banco consultado. O rascunho CIX e seu ensaio dimensional são evidências locais; não alteram esse estado.
