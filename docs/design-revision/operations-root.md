# Operação e consultas — revisão por tela

Base comparada: `94f365f9a7d857a539ca0343ad7026e97f16c9ba`, repositório Gilsantosz/ac-prod. As referências são as50 imagens enviadas pelo usuário. O pedido atual é aplicar o desenho em todas as telas preservando as funções; o ensaio200 sessões permanece suspenso.

| Tela/estado | Composição aplicada e comportamento mantido | Referência |
|---|---|---|
| Kanban/Buscar | Cabeçalho compacto; tipos de busca por rádio;3 blocos de filtros; resultados em linhas com identificação, vínculo produtivo, etapas, situação e ação. Busca exata, programas repetidos, paginação e links mantidos. |13 |
| Histórico do Kanban | Catálogo estreito pesquisável; resumo do lote; tabela de leituras com8 colunas; linha do tempo. Proveniência, limites de leitura e expansão mantidos. |14 |
| Identificação da coleta | Formulário e equipe à esquerda; opções de leitor à direita; conta autenticada e identificação da estação no topo. Login, matrícula, participantes e permissões usam os contratos anteriores. |10 |
| Coleta ativa/foco | Cabeçalho alinhado ao desenho; scanner, câmera, código individual, volume, contexto fixo, estado de leitura, KPIs, histórico e detalhes continuam disponíveis. A composição existente da base já segue as referências; a revisão preserva o painel e seus detalhes. |49/50 |
| Consulta de lotes | Busca e atalhos na mesma faixa; controles do lote, composição e cards no mesmo painel; explicação de CSV mantida visível. Exportações, seleção, conciliação e diálogos preservados. |46 |
| Consulta pelo celular | Em desktop, formulário à esquerda e resultados/conferência à direita; em celular, coluna única. Todas as buscas, medidas, leitor, foto, filtros, compartilhamento, confirmação e etiquetas continuam disponíveis. | Derivada13/46 |
| Etiquetas salvas | Lista compacta, seleção, ações por registro e conferência; mantém conta/setor, remoção individual, leitura atual, expiração, cancelamento e PDF. | Derivada46 |
| Reposição/estação | Layout existente comparado às referências; fila, métricas, filtros, seleção, acesso e painel dimensional mantidos. Texto longo de conectividade ajustado para caber no indicador. |47/48 |
| Escolher setor | Cards maiores com entrada destacada, lista real de células e contraste claro/escuro; seleção, autorização, atualização e troca mantidas. |27 |
| Login | Hero e arte existentes comparados à referência, com formulário, tema e recuperação mantidos. |45 |
| CSV de faltantes | Modal existente em duas colunas preservado e recapturado com arquivo sintético e mapeamento local, sem gerar prévia remota/aplicar baixas. |15 |

PCP, acompanhamento, apontamento em 3 colunas, marcenaria, rotas e integridade estão documentados em `people-admin.md` e `operations-admin.md`.

## Provas

- `tests/e2e/design-operations-complete.spec.js`:16 estados em 1440 claro e 390 escuro; mesma fixture na base e revisão. Sem overflow/erroJS/mutação de negócio.
- `tests/e2e/design-operations-extra.spec.js`:login, seleção de setor, apontamento ativo/rápido/completo, coleta ativa/foco, posto com peça, modalCSV com mapeamento e estado1100 px com menu expandido. API e sessões sintéticas, rede externa bloqueada, zero mutações de negócio.
- `tests/e2e/kanban-piece-search.spec.js`: busca individual, programa repetido, filtros, paginação e vínculos com cada peça, sem gravação.
- Os diálogos de detalhes de OrderConsultation e MobilePieceConsultation permanecem idênticos à base. Guardas de acesso, RLS, rotas e contratos de importação não foram flexibilizados.

A evidência de navegador usa dados sintéticos para inspecionar interfaces e controles. Não substitui ensaio de capacidade, integração remota ou comprovação de artefato publicado. Essas camadas são registradas separadamente na entrega.

## Revisão independente e correções

A revisão detectou e corrigiu2 riscos de CSS: explicação do modoCSV ocultada permanentemente e mínimos da busca incompatíveis com o menu aberto na largura intermediária. A explicação está visível e a grade se reorganiza até1200 px. A QA inclui1100 px com menu de 296 px.

## Validação integrada local

Lint e typecheck passaram. Build Vite/PWA passou. A primeira execução concorrente de 4310 testes passou 4288 e falhou 22; 19 eram timeouts por contenção local e os demais revelaram exclusão de célula ausente na lista, explicação de conta/setor nas etiquetas e expectativa antiga de título na busca. As 3 falhas reais foram corrigidas. A reexecução controlada dos 10 arquivos envolvidos passou 157/157; permissões de células passaram 4/4. Os checks oficiais do commit final são a barreira de publicação.

A inspeção do apontamento também corrigiu a eficiência sem base: exige registros válidos e meta positiva; a ausência dessas condições exibe — / Sem base, sem atribuir100% por padrão. Os testes cobrem ausência, zero registrado, metas inválidas e produção acima da meta.

## Integração dos checks oficiais

O primeiro ciclo oficial identificou o atributo numérico de Atingimento no cartão inteiro e botões de alerta com nomes acessíveis genéricos. A correção restaura `data-kpi` no valor e associa cada ação à mensagem real do alerta. Os scripts oficiais de sincronização de metas/temas/Excel (4 cenários com dois contextos) e dashboardMES (390/1280) passaram localmente, sem mudar suas assertions. Uma falha no teste de paginação de imagens do PCP não reproduziu no arquivo isolado nem nos3steps completos (108+142+13 testes); componente e teste não foram alterados por hipótese. A nova execução oficial continua obrigatória no head final.
