# Configurações, qualidade, alertas e envio de relatórios

Revisão sobre `94f365f9a7d857a539ca0343ad7026e97f16c9ba`, no checkout `Gilsantosz/ac-prod`, branch `codex/leoflow-design-complete-20261102`. As referências usadas são as imagens 06, 07, 18, 20, 22, 23, 31, 32, 34, 35 e o tema escuro 44 em `design-revision-references/index.md`.

## Auditoria e correção de composição

| Rota / aba | Lacuna observada antes | Referência | Correção aplicada | Evidência antes → depois |
| --- | --- | --- | --- | --- |
| `/configuracoes`, Geral / por acesso / por célula / por setor | Introdução extensa antes dos controles; configuração e links sem a hierarquia da referência | 07 | Seis áreas principais, ajuda recolhível, quatro subtabs compactas, configuração de largura inteira, três atalhos com ícones e descrições e rodapé de rascunho / restaurar padrão / salvar | `settings-general`, `settings-roles`, `settings-cells`, `settings-sectors` |
| `/configuracoes?tab=system-logs` e `/logs-sistema` | Filtros sem rótulos visíveis e expansão dependente do clique na linha | 31 | Linha de filtros rotulados, limpar recorte local, tabela e botão acessível de detalhes, mantendo expansão e paginação | `system-logs`, `system-logs-expanded` |
| `/configuracoes?tab=integrity-logs` e `/logs-integridade` | Controles sem hierarquia visual e recorte difícil de limpar | 32 | Filtros de validade / período identificados, limpar recorte, tabela em painel e paginação preservada | `integrity-logs` |
| `/configuracoes?tab=backups` e `/downloads-backups` | Arquivos e integração Drive em abas separadas; não havia composição tabela + Drive lateral | 34 | Quatro métricas reais, tabela de arquivos à esquerda e configuração Drive à direita, mantendo também as abas Políticas e Google Drive completas | `backups-files`, `backups-policies`, `backups-drive` |
| `/configuracoes?tab=alerts` e `/automacoes` | Regras em cartões verticais e edição apenas em modal; automações de apontamentos com formulário antes da lista | 35 | Tabela de regras à esquerda e editor com a primeira regra real à direita; automações de apontamentos com lista e formulário lado a lado | `automations-list`, `automations-editor`, `automations-production` |
| `/qualidade`, NC & 5W2H | Lista de cartões não seguia a tabela da referência; não havia datas explícitas | 20 / 22 | Tabela de NC com defeito / lote / posto / situação, filtros de situação em botões, pesquisa e disposição preservadas, expansão com o mesmo plano de ação e modal 5W2H intacto; datas de leitura aplicadas antes de paginação | `quality-ncs`, `quality-nc-expanded`, `quality-5w2h` |
| `/qualidade`, Controle Estatístico | O gráfico não tinha a linha de indicadores própria desta aba | 23 | Quatro métricas calculadas da amostra efetiva: inspecionado, rejeitado, proporção média e pontos fora dos limites; gráfico existente preservado | `quality-spc` |
| `/qualidade`, Pareto / Catálogo 6M | Hierarquia e painéis divergentes do conjunto visual | 20 / 23 | Cabeçalho contextual, abas e superfícies coerentes; todos os indicadores continuam na aba Pareto e o catálogo permanece acessível | `quality-catalog`; navegação e indicadores validados na mesma execução |
| `/alertas-mes/dashboard` | Gráficos em duas linhas e últimos alertas em cartões | 18 | Quatro KPIs existentes, quatro gráficos na mesma linha em desktop e tabela de últimos alertas com a mesma ação de detalhes | `alerts-dashboard` |
| `/alertas-mes` | Cartão externo adicional e ação com cor divergente | 18 / 44 | Cabeçalho e ação primária coerentes; painel operacional e seus detalhes mantidos integralmente | `alerts-center` |
| `/envio-relatorios?tab=schedules&channel=telegram` | Seletor de canal, configuração e agendamentos em blocos verticais; prévia só em diálogo | 06 | Três colunas: canal / configuração; última prévia confirmada pelo servidor; envios configurados. O diálogo original continua responsável pela confirmação de envio | `reports-telegram`, `reports-telegram-preview-dialog`, `reports-telegram-preview` |
| `/envio-relatorios?tab=schedules&channel=email` | Formulário e lista sem a composição da referência | 06 | Canal / configuração à esquerda, prévia real das opções do rascunho ao centro e agendamentos à direita; modal de edição e confirmação de exclusão preservados | `reports-email` |
| `/envio-relatorios?tab=schedules&channel=whatsapp` | Canal isolado da composição comum | 06 | Configuração à esquerda, relatório real ao centro e estado explícito da conexão empresarial à direita; copiar e abrir WhatsApp preservados | `reports-whatsapp` |
| `/envio-relatorios`, Destinatários / Grupos / Histórico / Diagnósticos | Precisavam de evidência junto à composição nova do gerenciador | 06 | Contrato dos callbacks de `Users` mantido; abas existentes continuam acessíveis | `reports-contacts`, `reports-groups`, `reports-history`, `reports-diagnostics` |
| `/ocorrencias` | Cabeçalho e composição fora da linguagem comum | 44 | Cabeçalho uniforme, três métricas do recorte real, filtros e painéis existentes | `occurrences` |
| `/gamificacao` | Título e seletor de mês separados da linguagem de páginas | 44 | Cabeçalho com filtro integrado e painéis de ranking preservados | `gamification` |

Cada nome de evidência existe em [antes](evidence/settings-quality/before) e [depois](evidence/settings-quality/after), com os sufixos `-1440-light.png` e `-390-dark.png`. Os manifests `results-1440-light.json` e `results-390-dark.json` registram as 31 capturas por resolução, a largura do documento, erros JavaScript e tentativas de mutação bloqueadas. São 62 capturas por fase.

## Comportamentos preservados e funções adicionadas

| Área | Comportamentos mantidos | Adição funcional |
| --- | --- | --- |
| Sessões | Permissão administrativa, carregamento somente da área autorizada, edição por papel / célula / setor, herança, versão otimista, erros de validação, descarte e salvamento | Restaurar padrão muda somente os dois campos gerais do rascunho. Não grava automaticamente nem apaga regras de papel / célula / setor |
| Logs | Filtros existentes, leitura autorizada, detalhes sob demanda, erros e paginação | Limpar filtros e controle explícito acessível para expandir / recolher o log |
| Backups / Drive | Geração manual, download, políticas, ativação, configuração, sincronização e ação de fechamento anual continuam com os mesmos handlers, confirmações e permissões | Drive também visível no contexto da tabela; leitura limitada já existente é habilitada nessa aba. Nenhuma integração é conectada pela mudança |
| Regras MES | Buscar, filtrar, atualizar, criar, editar, ativar / pausar, duplicar, testar diagnóstico e cancelar; validações e configuração por setor | Editor embutido opcional. Cancelar restaura a configuração existente, sem escrita. O modo modal continua suportado pelo componente |
| Qualidade | Pesquisa, disposição, situação, atualização periódica, ações 5W2H, fechamento com justificativa, permissões, catálogo, insights, exportação e detalhes de gráficos | Datas explícitas para métricas e NC. `getNonconformities` adiciona apenas `gte/lte(created_at)` usando `normalizeQualityBoundary`, antes de ordenar / paginar. Sem datas, o comportamento anterior é idêntico |
| Alertas | Filtros, atualização, resolução, reabertura, escopo e diálogos de detalhes | Tabela dos últimos alertas usa o mesmo item e a mesma abertura de detalhes |
| Telegram | Agendamentos, públicos autorizados, destinos, cotas, capacidade, prévia, teste, revisão, histórico, ativação / pausa, edição e exclusão; bloqueio de envio quando a prontidão não está confirmada | Última prévia confirmada permanece visível em modo de leitura após fechar o diálogo. A prévia não faz nenhum envio |
| E-mail / WhatsApp | Callbacks e verificações existentes; configuração, prévia, cópia, abertura do WhatsApp e agendamentos por canal | Prévia de opções do e-mail identificada como configuração; estado empresarial do WhatsApp explícito. Nenhum conteúdo produtivo ou agendamento automático é inventado |
| Ocorrências / gamificação | CRUD, filtros, exportação, permissão, tabelas / gráficos e seleção de mês | Indicadores de ocorrências calculados somente do recorte carregado |

O arquivo `QualityChartDetailsModal.jsx` está byte a byte igual à base. O bloco inteiro a partir de `Modal 5W2H` em `NonconformitiesListTab.jsx` e o bloco inteiro dos diálogos de escopo / detalhes de `MesAlertsDashboardPage.jsx` também estão idênticos. `OperationalAlertsPanel.jsx` não foi editado. Os estilos novos são locais das páginas; não alteram primitivas nem portais de detalhes.

## Verificação

- `SystemSettings`, `MesAlertsPage`, `Gamification.theme`, `MesRuleSettings`, `qualityService` e `qualityNonconformitiesFilters`: **38 testes aprovados em 6 arquivos**. Inclui Cancelar no editor MES embutido, tanto após editar uma regra existente quanto ao criar uma nova, comprovando zero escritas. O teste de datas usa registros dentro e fora dos limites, filtros existentes, `limit=1/offset=1`, contagem anterior ao recorte e enriquecimento de ações. Outro caso garante ausência de limites temporais e preservação do offset quando datas não são informadas.
- `TelegramReportControls`, `WhatsAppReportControls` e `passwordRecovery`: **9 testes aprovados em 3 arquivos**. Incluem preservação de escopo de destinatários / turnos / células e bloqueio da interseção não autorizada.
- ESLint dos arquivos alterados neste escopo: aprovado.
- `tests/e2e/settings-quality-reference.spec.js`: **2/2 antes e 2/2 depois**, em Chromium, 1440 claro e 390 escuro. Verifica navegação das abas, expansão do log / NC, modal 5W2H, prévia Telegram, limites de data na requisição NC, ausência de overflow e ausência de erros JS.
- Toda a prova usa identidades e dados sintéticos. HTTP externo é interceptado, WebSockets são encerrados e ações de integração / envio / mutação são bloqueadas. Nenhum e-mail, Telegram, WhatsApp, backup ou diagnóstico real foi executado. Não houve mudança de DB, planos, gates ou credenciais.

A validação visual local não comprova publicação. O build integrado e o fluxo oficial de release pertencem à validação final do checkout completo.

### Revisão da ativação com editor aberto

Uma revisão independente identificou que ativar / pausar pela tabela podia deixar a revisão otimista anterior no formulário embutido. A mutation agora retorna `id`, `revision` e `active` confirmados pelo servidor. Essa confirmação atualiza somente revisão / ativação do rascunho da mesma regra e da mesma revisão anterior; campos digitados permanecem intactos. A seleção explícita acompanha a regra pelo ID, sem remontar o formulário.

Revisões encontradas por Atualizar não são adotadas automaticamente pelo rascunho: um conflito real de outra sessão continua impedindo a gravação e mantém os valores digitados. `MesRuleSettings.test.jsx` passou **10/10 testes**, incluindo pausa / reativação com seleção inicial e explícita seguida de salvar com revisão correta, preservação de alterações locais, Cancelar sem gravação adicional e atualização concorrente que mantém o conflito. Nenhuma guarda de concorrência ou autorização foi removida.

## Recuperação de acesso e página inexistente

Escopo adicional: `ForgotPassword.jsx`, `ResetPassword.jsx` e `PageNotFound.jsx`. Essas telas canônicas não possuem imagem exclusiva; seguem a referência de login 45, o hero existente `public/brand/leoflow-wood-hero.jpg` e os temas claro / escuro.

| Rota / estado | Lacuna antes | Correção | Evidência |
| --- | --- | --- | --- |
| `/forgot-password` | Cartão central genérico, sem a composição do login | Cabeçalho Leo Flow, hero, cartão compacto, tema e orientação contextual, preservando envio / confirmação / erro / retorno | `forgot-password` |
| `/reset-password`, link inválido | Tema escuro fixo com brilho e formulário sem relação com o login | Mesmo layout de acesso, estados de validação / link inválido / sucesso / formulário em superfícies adequadas ao tema | `reset-invalid` |
| Rota inexistente, 404 | Tela clara fixa sem identidade Leo Flow | Hero e cartão com 404, caminho solicitado e retorno ao início; nota administrativa continua condicionada à consulta de usuário | `not-found` |

As evidências estão em [antes](evidence/auth-recovery/before) e [depois](evidence/auth-recovery/after), nos mesmos tamanhos e temas. `tests/e2e/auth-recovery-reference.spec.js` passou **2/2 antes e 2/2 depois**, com seis capturas por fase, sem overflow / erros JavaScript. A prova preenche um e-mail sintético e verifica o formulário sem enviar; verifica o link inválido e a navegação para solicitar outro link. Toda rede externa é interceptada, sem escrita remota.

O trecho de cada função desde `export default function` até o `return` principal é byte a byte igual à base nas três telas. Assim, estados, validação do link, consumo / limpeza de token, atualização da senha, logout e redirecionamentos mantêm a implementação anterior. Apenas imports, composição, aparência e texto administrativo foram ajustados. `passwordRecovery` continua com os testes acima aprovados. `AuthRecoveryLayout` é um wrapper específico destas páginas, sem alteração de primitivas. O lint padrão exclui `src/lib`, incluindo `PageNotFound`; o arquivo foi validado pelo parser / navegador junto às demais telas.
