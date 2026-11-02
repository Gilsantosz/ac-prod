# Pessoas e administração — validação do design

Checkout isolado: `/private/tmp/leoflow-design-refresh-20261102`, repositório `Gilsantosz/ac-prod`, branch `codex/leoflow-design-refresh-20261102`, base `54676129fea396a8c372e8d76e7ebcaa16617179`.

## Comportamentos verificados

- Editor de operador reorganizado nos grupos colaborador, acesso/jornada, vínculo operacional, postos autorizados e permissões adicionais. Preservados os campos, estados e payloads RH/operador. PIN vazio preserva o atual; mostrar/ocultar não grava nem altera o valor. A máquina principal continua opcional com máquina autorizada preservada. Telefone/e-mail permanecem acessíveis na seção recolhível.
- Indicadores de férias calculados com dados autorizados e a seleção atual; matrícula/célula exibidas na tabela. Aprovar e lançar abre com simulação de equipe, mantendo o fluxo em duas etapas e revisão esperada. Uma pessoa já ausente ou com planejamento não é descontada duas vezes.
- Ausências filtradas pelo colaborador real na URL, com lista e contadores coerentes. Registros manuais continuam remetendo ao relatório de origem. O cálculo de horas continua opcional e depende das jornadas existentes.
- Busca de setores por nome/descrição/célula e filtro ativo/inativo, com o mesmo resultado nas visualizações cards/lista e edição preservada. Nenhuma ativação de controle foi efetuada.
- Nova moldura optativa aplicada aos formulários tocados. Modais de detalhes de pessoas, células e consulta mantidos sem alteração.

## Evidência local

- **61 testes em 10 arquivos passaram**, cobrindo operadores, permissões de células/usuários, atualização de pessoas após salvar, setores, fluxo de férias e telas/carregamento de pessoas. Depois do ajuste final de compactação do editor, os 5 testes dos dois arquivos de operador passaram novamente.
- **2 cenários Playwright passaram:** claro a 1440 × 1000 e escuro a 390 × 844, com navegação por operador, aprovação de férias, seleção de colaborador nas ausências e busca/lista de setores. Todas as requisições HTTP e WebSocket do Supabase foram interceptadas; mutações de operador/férias eram negadas pelo fixture e a lista de mutações permaneceu vazia.
- A captura final dos oito screenshots foi repetida após a correção global de sobreposição do Copilot: **2 cenários passaram em 15,3 s**. A inspeção do editor de operador a 390 px confirma o rodapé e suas ações desobstruídos.
- ESLint dos arquivos de implementação tocados e `git diff --check` passaram.
- O fixture de login passou a selecionar o campo Senha com correspondência exata, preservando o botão acessível Mostrar senha. A asserção do horizonte de férias passou a examinar a consulta habilitada; o gerador recolhido mantém uma consulta desabilitada com sua própria janela.

Os screenshots são de **dados sintéticos locais** e não representam o estado da produção:

| Tela | Claro desktop | Escuro celular |
| --- | --- | --- |
| Editor de operador | [1440 px](evidence/operator-light-1440.png) | [390 px](evidence/operator-dark-390.png) |
| Aprovação de férias | [1440 px](evidence/vacation-approval-light-1440.png) | [390 px](evidence/vacation-approval-dark-390.png) |
| Ausências filtradas | [1440 px](evidence/absence-light-1440.png) | [390 px](evidence/absence-dark-390.png) |
| Setores filtrados | [1440 px](evidence/sectors-light-1440.png) | [390 px](evidence/sectors-dark-390.png) |

Comando do browser: `PLAYWRIGHT_SKIP_WEBSERVER=1 PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npx playwright test tests/e2e/design-admin-reference.spec.js --workers=1 --output=/private/tmp/leoflow-admin-e2e-results`.

Nenhuma migration, envio externo, integração, infraestrutura paga, commit ou operação remota foi feita por esta frente. Build/tipos globais, integração, publicação e SHA servido são evidências separadas da coordenação principal.
