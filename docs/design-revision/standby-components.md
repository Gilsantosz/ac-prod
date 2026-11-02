# Componentes de Embalagem, Expedição e Baixa Manual

Base: `94f365f9a7d857a539ca0343ad7026e97f16c9ba`, checkout `Gilsantosz/ac-prod` em `/private/tmp/leoflow-design-complete-20261102`. Referências:42 Embalagem,43 Expedição,37 Apontamento MES e50 Coleta/Bipagem, no [índice durável](/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/design-revision-references/index.md).

## Disponibilidade das rotas

`/baixa-manual`, `/embalagem` e `/expedicao` permanecem em `STANDBY_PAGE_PATHS`. `isRouteOnStandby`, regras de acesso, aliases, menu e o redirect do `ProtectedRoute` são idênticos à base. Não houve ativação ou ocultação de redirect. [Prova de integridade](evidence/standby-route-integrity.json): `src/config/appRoutes.js`, `src/components/ProtectedRoute.jsx` e `src/App.jsx` byte a byte iguais à base, com SHA256 registrado.

As referências42/43 mostram uma proposta visual em espera. Os componentes existentes contêm fluxos operacionais reais. A revisão organiza esses componentes e preserva suas operações; a publicação desta revisão não os torna disponíveis nas rotas protegidas.

## Auditoria e composição

| Componente | Lacuna anterior | Composição aplicada | Comportamentos conservados |
| --- | --- | --- | --- |
| `PackagingPage.jsx` | Header grande, fluxo MES e cinco KPIs precediam as abas e a operação. Cards e alturas dificultavam a leitura da fila/volume/checklist em conjunto. | Header compacto com abas Capa/Lote; três colunas fila, volume/scanner e relação de peças; indicadores globais e fluxo conservados em bloco secundário. Painéis brancos/charcoal, ações cobalt e ícones de estado pastel. | Capas e lotes, criação de volume, seleção, bipagem, feedback sonoro, remoção de peça, fechamento/reabertura com permissão, impressão de etiqueta, checklist, busca e liberação para expedição. Mesmos serviços e handlers. |
| `ShippingPage.jsx` | Header/KPIs grandes precediam o checklist; transporte e volumes faltantes tinham baixa prioridade visual. | Header/abas compactos, fila/checklist/transporte/faltantes em três colunas e indicadores secundários. Labels acessíveis para transporte e scanner. | Capas/lotes, criação de expedição/checklist, dados de transporte, scan por volume, conferência, exceções/faltantes, progresso e liberação completa. |
| `ManualProductionEntryPage.jsx` | Formulário e regras ocupavam a área principal; histórico ficava isolado abaixo. | Três indicadores compactos; formulário à esquerda, resumo do contexto e saldo no centro, histórico e filtro à direita. Informações de proteção permanecem disponíveis abaixo. Seletores/campos com nomes acessíveis; resumo identificado como volume ainda a registrar. | Políticas de etapa e escopo do operador, lote geral obrigatório e saldo confirmado, quantidade inteira, turno, responsável, notas, prevenção de duplicidade no serviço, atualização dos KPIs e histórico. Nenhum botão de duplicar/corrigir foi fabricado a partir da referência37. |

## Correções de comportamento encontradas na conferência

- `ShippingPage` usava `Plus` em “Iniciar Expedição” sem importá-lo. O ícone agora é importado e o formulário pode abrir sem referência indefinida.
- O botão “Cancelar” do formulário de transporte agora tem `type="button"`; cancelar fecha o formulário sem submeter a criação da expedição.
- Uma capa selecionada sem expedição/checklist ativo não exibe mais “Carga100%Conferida” a partir de uma lista vazia. O painel solicita iniciar a conferência; os serviços e a regra de liberação não foram modificados.

## QA e evidência

Chrome local em1440×1000 claro e390×844 escuro, exclusivamente com identidade e dados sintéticos. Um módulo temporário de harness é criado pelo teste, compilado pelo Vite e removido ao terminar; o HTML é fornecido somente pela interceptação do Playwright. Não há nova rota de produto nem arquivo de harness no resultado final.

- ANTES: base94f limpa em4187, 2 testes passaram. Seis [PNGs antes](evidence/standby-components-before/PackagingPage-1440-light.png).
- DEPOIS: revisão em4175, 2 testes passaram. Oito [PNGs depois](evidence/standby-components-after/PackagingPage-1440-light.png), incluindo o formulário de transporte.
- Selecionar capa e volume, carregar itens/checklist e progresso, escolher lote geral/saldo e preencher a quantidade foram executados. O formulário de transporte foi aberto, preenchido e cancelado; nenhum save/scan/fechamento/liberação foi acionado. Todos os endpoints Supabase e WebSockets foram interceptados, sem uso de dados reais.
- Zero `pageerror`, zero escrita de negócio e zero overflow do documento nos dois viewports. Assertions específicas confirmam que cancelar não grava e que ausência de checklist não mostra carga conferida.
- [Resultados antes](evidence/standby-components-before/results-1440-light.json), [resultados depois](evidence/standby-components-after/results-390-dark.json), [manifesto visual](evidence/report-visual-manifest.json). ESLint e `git diff --check` do escopo passaram.

A validação de componentes não comprova operação em uma rota ativa, integração externa ou desempenho de produção. Serviços, dados e autorizações continuam dependentes do ambiente real existente. Nenhuma integração, SQL, migração, envio, infraestrutura, commit ou push foi criada nesta frente.
