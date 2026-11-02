# Bloco 2 — Histórico PCP e Buscar Kanban

Implementação local sobre `Gilsantosz/ac-prod`, branch `codex/leoflow-reference-block2-20261102`, base `3e937a1df6af0911a84b9aa338266601b86ce9d8`. Não houve commit, push, migração, publicação ou operação de negócio remota nesta entrega.

## Referências e composição

- **Imagem 2:** header `PCP / Retaguarda` / `Histórico de importações`, período e turno, faixa de busca/status/limpar, tabela com as dez colunas na mesma sequência, ações por ícone e paginação inferior.
- **Imagem 3:** header `KANBAN` / `Buscar`, setor/turno/célula, navegação Buscar/Kanban/Lotes, formulário em três blocos com os quatro modos, abas Peças/Lotes e linhas com desenho, identificação, vínculo produtivo, roteiro, status e ações.
- **Exceção explícita da imagem 2:** miniaturas vêm do desenho original importado. Não há colorização, material, perspectiva, peça 3D ou geometria gerada pelas medidas. O caminho SVG representa a vetorização já existente do arquivo original; ausência ou erro fica indisponível.

A inspeção visual comparou as referências fornecidas com as capturas de desktop e mobile, claro e escuro. As capturas mantêm o chrome real do aplicativo. Nomes, quantidades, estados, etapas e datas vêm das respostas sintéticas interceptadas e não foram alterados para copiar valores da imagem. Por isso, o fixture tem 8 importações e 1 lote entre 6 peças, em vez dos 56 registros / 3 lotes ilustrativos da referência.

## Implementação e integração

| Arquivo | Responsabilidade |
| --- | --- |
| `src/pages/PcpImportHistoryPage.jsx` | Página standalone que reutiliza `PromobIntegration`, sem duplicar a lógica de histórico. |
| `src/pages/PromobIntegration.jsx` | Mesmo controlador de histórico para a página nova e `/pcp?tab=history`; busca, filtro de status/período, ordenação e paginação no servidor, guardas contra resposta antiga, download, retomada, exclusão/cancelamento, limpeza, imagens e encerramento administrativo preservados. |
| `src/components/promob/OriginalPcpDrawingThumbnail.jsx` | Leitura limitada a dois desenhos por batch, com RLS e o leitor privado `loadPieceLabelDrawings`; busca individual usa `loadConsultationPieceDrawing`. Usa prefixos canônicos de invalidação e chaves específicas para miniaturas, sem compartilhar o formato dos dados das consultas existentes. |
| `src/components/traceability/LotSearch.jsx` | Debounce de 350 ms, quatro modos e filtros exatos; query keys de usuário/permissão/setor/geração preservadas; sinal de cancelamento e cursor preservados. Abas e tabela usam somente resultados reais. |
| `src/pages/Traceability.jsx` | Mudança visual restrita ao ramo `search`. Histórico do bloco 1 e o quadro mantêm os seus renderers e ações. Setor usa o workspace validado existente. |
| `src/lib/traceabilityPieceSearch.js` | Única alteração: incluir `shift` no SELECT das leituras. A coluna já aparece em `productionHistoryService` e na migração existente `20261014165158_collection_history_point_scope.sql` (`sr.shift`). Matching, cursor, limites, autorização e cancelamento não foram alterados. |
| `src/styles/block2-history-search.css` | Estilos scoped das imagens 2 e 3. |

Integração de rota/menu é responsabilidade do agente principal: canonical `/pcp/historico`, alias `/integracoes/promob/historico`, mesma permissão `view_pcp`. O componente standalone também permite retomar um arquivo sem perder a prévia preparada pelo controlador existente. Os links legados continuam disponíveis.

O detalhe da peça abre `MesAlertFullDetailDialog` com `target={kind:'piece', id}` e a classe exportada pelo novo detalhe compartilhado. O loader canônico continua conferindo setor, alvo e snapshot; o resultado cru da busca não é convertido em um detalhe confirmado.

## Dados ausentes e limites explícitos

- `retention_until` é exibido quando existe; um valor ausente fica `—`. Não se acrescentam quatro anos ao relógio nem à data de importação.
- O badge traduz o status armazenado, que fica também em `data-import-status`. `parsed` significa `Lido`; não é apresentado como processamento confirmado. Estados desconhecidos mantêm o valor recebido.
- Importações não possuem um turno próprio no modelo existente. O controle `Todos os turnos` permanece indisponível com explicação, sem inventar vínculo ou filtro. Período, status, busca e paginação consultam o servidor.
- O seletor de setor contém apenas os workspaces autorizados. A seleção segue `changeSector`, com a validação e a troca de geração existentes; não agrega setores por fora do isolamento.
- Na busca, turno e célula filtram as leituras dos registros carregados. Quando existe uma próxima página, o texto informa a parcialidade e mantém `Ver mais peças correspondentes`, inclusive quando a página atual tem zero correspondências. A aba Lotes derivada de peças conta peças encontradas, sem chamar esse número de total do pedido.
- O modo geral continua usando o serviço existente, com limite de 500 e orientação para refinar o termo. Um limite atingido não é apresentado como confirmação de ausência global.
- O histórico permite ordenar por oito campos que existem no batch; cobertura de imagens é um agregado separado e não recebe uma ordenação global simulada. O ID é o segundo critério para estabilizar a paginação.
- No mobile, as tabelas mantêm todas as colunas em rolagem horizontal contida. Capturas adicionais registram ações e roteiro à direita, além do enquadramento inicial; o documento não transborda horizontalmente.

## Evidência

- `before/`: 8 imagens, duas páginas × 1440/390 × claro/escuro, capturadas antes das alterações das páginas.
- `after/`: capturas correspondentes na rota standalone integrada, mais as vistas de ações/roteiro no mobile e recibos por contexto.
- `after-originals/`: caso separado que responde ao Storage com um BMP monocromático sintético e usa o decoder e o leitor privados reais. Comprova duas miniaturas originais / contador e o desenho individual no resultado da busca. Não modifica o fixture antes/depois sem desenhos.
- `evidence-manifest.json`: SHA-256 de fontes, referências, capturas, recibos e relatórios de verificação.
- Cópia para revisão fora do repositório: `ROOT/review/history-search`, sob o diretório das referências fornecidas.

Os testes de navegador usam `operationDesignFixture` → `pageInteractivityFixture` → `localNetworkFence` / `pcpFixture`. Requisições Supabase são interceptadas; rede externa não interceptada é bloqueada. Escritas de tabela/RPC de negócio são recusadas e os testes exigem zero mutações de negócio. O caso BMP também intercepta o Storage; nenhum desenho de produção foi baixado.

## Verificações

- Vitest: **67 testes em 7 arquivos**, cobrindo retomada no mesmo batch, upload e reconsulta de cobertura, autorização, troca de setor, exclusão/reautenticação/limpeza, encerramento administrativo, página após exclusão, cursor da busca, contagem parcial, modal canônico e origem/ausência/escopo do desenho.
- Playwright: **4 contextos** de before e **4 contextos** de after integrado; **1 caso adicional** com desenhos originais. Asserções de dez colunas, busca, limpar, ordenação, status, período, tamanho de página, abas, filtro de lote e ausência de overflow do documento.
- ESLint scoped e `git diff --check` sem erros nos arquivos desta frente.

Os arquivos de relatório em `verification/` registram a execução final. Build/typecheck globais são coordenados pelo agente principal, depois da integração das demais frentes.

## Reproduzir o QA

Com o servidor local em `http://127.0.0.1:4202/`, usando configuração sintética e sem HMR/watch:

```sh
PLAYWRIGHT_BASE_URL=http://127.0.0.1:4202/ PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test tests/e2e/block2-history-search.spec.js --workers=1
BLOCK2_REVIEW_DRAWINGS=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:4202/ PLAYWRIGHT_SKIP_WEBSERVER=1 npx playwright test tests/e2e/block2-history-search.spec.js --workers=1 --grep '1440 light'
```

Reinicie o servidor a cada alteração de fonte quando watch estiver desativado. O fixture `before` exige a revisão base das páginas, não o código novo: as imagens de baseline foram preservadas e não devem ser sobrescritas pela versão implementada.
