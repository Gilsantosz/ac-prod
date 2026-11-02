# Bloco 1 — Consulta de Lotes e Pedidos

Implementação limitada à consulta (`/consulta-pedidos`), na base `50d48531877a8258e36d12fe015f5cc2eb7c620b`, branch `codex/leoflow-reference-block1-20261102`. Referência fornecida: `codex-clipboard-9790d40f-1274-42d6-a447-05ef06898092.png` (imagem 1). O catálogo sempre visível é a alteração explícita solicitada sobre essa referência.

## Comparação estrutural e evidência

| Elemento | Lacuna observada na base | Composição entregue |
| --- | --- | --- |
| Cabeçalho e busca | Acesso rápido era um botão para expandir outros lotes; atualização estava dentro do resultado | Cabeçalho com atualização e consulta pelo celular; formulário numa faixa, com acesso rápido e orientação acessível |
| Lotes em andamento | Catálogo desaparecia ao abrir um lote ou executar uma busca | Painel permanente, paginado, com ações por UUID; lote acessado destacado, cliente real da composição e estado de consulta; carga do catálogo independente da leitura de detalhes |
| Identificação e quatro indicadores | Identificação, modos, documentos e explicações ocupavam faixas separadas | Identificação e controles no cabeçalho do mesmo painel dos quatro indicadores; explicações comuns em disclosure; alertas e verificações continuam expostos |
| CSV | Arquivo e ações apareciam sem a faixa de estatísticas da referência | Estado do arquivo vigente, quatro estatísticas reais e download direto, mantendo atualização, conciliação e faltantes/histórico |
| Categorias | Cards e notas extensas sem painel compacto | Painel com onze categorias em seis/cinco colunas no desktop, ícones, quantidades, embalagem e critérios acessíveis |
| Relação de peças | Busca, situação e seleção distribuídas por três faixas (~270 px) | Faixa de 99 px com busca, categoria, situação, quantidade selecionada e três ações principais; restantes ações no menu acessível |
| Tabela | Identificação de pedido/rastreabilidade ocupava linhas altas | Mesmos dados em linhas compactas; desenho, códigos e modais de detalhe preservados integralmente |

A captura desktop final mede **1.349 px**, incluindo **150 px** do novo catálogo. O mesmo cenário da base media cerca de **2.180 px**, sem o catálogo exposto. A referência tem cerca de 1.156 px e não contém esse catálogo. Valores e quantidades das capturas são sintéticos; não foram copiados da imagem para o produto.

| Cenário | Antes | Depois | Menu de ações |
| --- | --- | --- | --- |
| 1440 claro | [Página](before/content-1440-light.png) | [Página](after/content-1440-light.png) | [Aberto](after/selection-actions-1440-light.png) |
| 1440 escuro | [Página](before/content-1440-dark.png) | [Página](after/content-1440-dark.png) | [Aberto](after/selection-actions-1440-dark.png) |
| 390 claro | [Página](before/content-390-light.png) | [Página](after/content-390-light.png) | [Aberto](after/selection-actions-390-light.png) |
| 390 escuro | [Página](before/content-390-dark.png) | [Página](after/content-390-dark.png) | [Aberto](after/selection-actions-390-dark.png) |

As imagens `consultation-*` registram o viewport de 1.100 px; `content-*` registram todo o conteúdo da página. Os recibos por cenário registram altura, dimensões dos painéis, leituras, escritas e erros.

## Controles e contratos preservados

| Fluxo existente | Local atual e comportamento |
| --- | --- |
| Lote, pedido, código de barras/usinagem, resultados ambíguos e código com zeros | Mesmo formulário e handlers, mesmos resultados e UUIDs canônicos |
| Catálogo: carregar, erro, retry, vazio, avançar, voltar, atualizar | Painel permanente, mesma consulta autorizada de metadados e mesmo cursor; sem baixar composições de lotes não escolhidos |
| Lote atual e troca por outro lote | Seleção por UUID; clique no atual não relê composição; filtros e seleção são limpos na troca |
| Baixa sem arquivo | Mesmo componente autorizado e confirmação. Em lote geral, evita repetir o mesmo UUID se a ação já está no catálogo. Em consulta de pedido, mantém os lotes relacionados identificados em seção própria |
| Lote completo/faltantes do CSV, originais/reposições | Mesmos selects, critérios, snapshots, limites e avisos |
| Baixar PDF, imprimir PDF, etiquetas do filtro e organizar cards | Controles do painel do lote; Atualizar movido ao cabeçalho. Cancelar organização continua sem persistir |
| Seleção entre páginas, todos do filtro, limpar, excluir itens | Checkboxes e menu “Mais ações da seleção”, com handlers e guardas anteriores |
| Reposição, imprimir etiquetas selecionadas, PDF da seleção | Três ações principais na faixa da relação, com os mesmos nomes acessíveis e disabled/permissões |
| Baixar etiquetas selecionadas, imprimir PDF da seleção, sentido do rolo | Menu “Mais ações da seleção”; Escape fecha e devolve foco ao acionador |
| Busca por descrição/medidas, situação, categorias, paginação | Mesmos handlers; select de categoria adicionado usando `applyCategory`, sem alterar classificações ou consultas |
| CSV: permissão, upload, mapear, prévia, confirmar, retomar/interromper, pendências, histórico | Fluxo original mantido. Estatísticas novas são apenas projeções do arquivo vigente; campos indisponíveis mostram `—` |
| Peça: detalhes, desenho, códigos, PDF, etiqueta e reposição individual | JSX dos modais e componentes de detalhe idênticos byte a byte à base |

O catálogo retorna código/contexto de arquivo. Não foi inventado cliente ou estado de produção para lotes ainda não abertos: o contexto disponível é mostrado e o estado diz “Disponível para consulta”. O lote acessado usa o cliente da composição autorizada e mostra encerramento/arquivamento quando informado pelo backend. O novo catálogo continua limitado à página existente de metadados; não foi feita leitura integral de todos os lotes.

## Validação

- **159/159 testes Vitest, 10 arquivos**, em 63,79 s: consulta, categorias, medidas, códigos, documentos, reposição, CSV, baixa, seleção entre páginas, revisão otimista, paginação v2 e isolamento por setor/respostas tardias.
- **6/6 testes Chromium**, em 38,3 s: quatro capturas/interações (1440 e 390, claro/escuro) e dois percursos existentes de atalhos. Conferem catálogo sempre exposto, seleção atual, cliente, UUIDs acessados, nenhuma releitura ao clicar no atual, limpar seleção na troca, contagens CSV, ações do menu, seleção de página/filtro, orientação do rolo, Escape/foco, Organizar/Cancelar e CSV/Escape.
- Ajuste visual final: paleta local por categoria alinhada à referência (roxo, laranja, azul, verde, rosa, teal e cinza), com tints próprios por tema. Bordas neutras independentemente da quantidade; azul somente na seleção/foco. Contraste mínimo ícone/tint: **3,83:1**. **4/4 cenários Chromium repetidos** após esse ajuste, em 36,1 s; os 159 testes funcionais anteriores não foram repetidos por não haver mudança de lógica.
- Fechamento de texto: “Conciliação de faltantes por CSV” na consulta via título opcional, mantendo o padrão legado nas outras chamadas; “Peças do lote” e “Peças do pedido” conforme o alvo. **2/2 cenários desktop claro/escuro repetidos** em 19,0 s. Capturas desktop refletem esses textos finais; capturas mobile são da rodada de paleta, anteriores somente a esse ajuste de texto.
- ESLint focado e `git diff --check` aprovados.
- [Preservação byte a byte](preservation.json), [recibo com hashes e resultados](receipt.json) e [saída final dos checks](checks.txt).

Execução visual isolada em `http://127.0.0.1:4201/ac-prod/`, cache Vite `/private/tmp/block1-vite-cache-4201`, chave pública sintética `public-e2e-test-only`, flags legadas falsas e fixture PCP existente. A fixture intercepta a API Supabase, bloqueia WebSocket, devolve 403 para mutações e usa somente registros sintéticos. Os quatro cenários terminaram com uma leitura do catálogo, duas composições escolhidas, zero escritas e zero erros de página.

Comandos reproduzíveis:

```sh
PLAYWRIGHT_BASE_URL=http://127.0.0.1:4201/ac-prod/ PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test tests/e2e/consultation-block1-reference.spec.js tests/e2e/consultation-quick-lots.spec.js --workers=1 --project=chromium
npx vitest run src/pages/OrderConsultation.test.jsx src/pages/OrderConsultation.replacements.test.jsx src/pages/OrderConsultation.missing.test.jsx src/pages/OrderConsultation.documents.test.jsx src/pages/OrderConsultation.interactivity.test.jsx src/pages/OrderConsultation.completion.test.jsx src/pages/OrderConsultation.paging.test.jsx src/pages/OrderConsultation.search-barcodes.test.jsx src/pages/OrderConsultation.ongoing-lots.test.jsx src/components/consultation/ExternalPackagingPanel.test.jsx --maxWorkers=2
```

Não houve alteração de serviço, banco, migração, plano, gate, primitive ou CSS compartilhado; nenhum commit, push ou acesso a dados de negócio de produção foi executado nesta frente. Publicação e validação integrada pertencem ao fluxo do agente principal.
