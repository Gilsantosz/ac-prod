# Histórico de conclusões por CSV no Painel

## Problema confirmado

Em 20/10/2026, o Painel publicado no LeoFlow confirmou os dados do dia, mas a
consulta histórica continuou falhando após atualização manual com o perfil
Embalagem no setor LSM. O histórico do modo diário usa o intervalo de
24/09/2026 a 19/10/2026: `getDashboardPeriodRange` começa sete dias antes do
primeiro dia do mês. A consulta do próprio dia 20/10 é independente.

A reprodução do RPC existente com os mesmos JWT claims e cabeçalho de setor,
em transação somente leitura limitada a seis segundos, terminou com SQLSTATE
57014. A função privada existente é `SECURITY DEFINER`, de proprietário
`postgres`, com `search_path=pg_catalog`, timeout configurado de 20 segundos
e execução concedida apenas a `postgres` e `authenticated`.

## Alteração aplicada

A migração `20261020162249_dashboard_history_snapshot_decode.sql` modifica
somente a projeção privada de leitura. O wrapper público, as permissões, os
registros de produção, decisões, evidências, datas e regras de contabilização
permanecem com o mesmo contrato.

Cada snapshot de auditoria é descomprimido uma vez, usando uma expressão JSONB
que preserva o objeto e uma barreira lateral `OFFSET 0`. A projeção mantém
as mesmas extrações e os mesmos campos estreitos. Snapshots que não são objetos
continuam produzindo campos nulos e sendo excluídos pelas validações existentes.
`jsonb_to_record` foi avaliado e descartado porque ficou mais lento nos dados reais.

As CTEs posteriores carregam somente os campos usados. Os snapshots são
descartados depois da formação dos quatro arrays canônicos; não seguem para
as junções, ordenações e janelas por operação. A validação B1, a exclusão de
sobreposição real/manual, a primeira conclusão por peça/etapa, o escopo de
setor/lote/célula e os valores desconhecidos não foram flexibilizados.

## Medições reais antes da aplicação

Os probes usaram o projeto `ac-prod / uozuzdfvnufsjsonswag`, os claims do perfil
Embalagem `1a8f2b6e-d169-45b6-92af-530250e7baa9` e o setor LSM
`e36fd6d0-6024-448c-97d3-cdf21d98bf0d`. O SQL extraído reproduz o corpo da função
definer com os mesmos filtros explícitos e auxiliares de autorização; não
adiciona RLS de outro papel ao plano interno. Todos os probes terminaram em
`ROLLBACK`, sem DDL ou escrita de produção pelo agente.

- `scoped_decisions`, 8.941 decisões: 5.321,909 ms na projeção original e
  392,388 ms após descompressão única.
- O candidato somente com descompressão ainda excedeu o probe completo de
  15 segundos. Essa versão não foi aprovada para aplicação.
- O candidato com projeções estreitas concluiu o histórico completo em
  **5.478,892 ms de execução**, com 17,180 ms de planejamento, conforme
  `EXPLAIN (ANALYZE, BUFFERS, SUMMARY, FORMAT JSON)`.
- Os índices existentes de origem `(batch_id, barcode_normalized)` e imagem
  `(batch_id, file_key)` foram usados. Nessa primeira etapa não foi criado um
  índice adicional. As etapas posteriores estão descritas abaixo; não houve
  ajuste global de memória, mudança de infraestrutura ou cache de totais.

Essas são medições de consultas específicas, sem teste sustentado de carga e
sem constituir SLO, capacidade global ou garantia de latência de todas as páginas.

## Resposta integral do candidato

A mesma projeção histórica produziu um JSON completo com MD5
`b164354cb5d18a22959da3f1ec9f9ce3`, 2.921 entradas e 573 grupos de corte:

| Medida | Resultado |
| --- | ---: |
| Peças físicas distintas | 8.941 |
| Operações por peça/etapa | 40.364 |
| Operações comprovadas | 8.941 |
| Operações inferidas | 31.423 |
| Importações de origem | 10 |
| Sobreposições reais/manuais ou etapas sem célula | 0 |
| Peças de Bordo | 7.532 |
| Bordo com metragem comprovada | 5.504 |
| Bordo com metragem desconhecida | 2.028 |
| Metros comprovados de Bordo | 9.508,78186 |
| Peças de corte com área e formato conhecidos | 8.941 |
| Consumo real de chapas | Desconhecido (`null`) |

Os volumes em peças por célula foram: Corte 8.941; Embalagem 8.941; Separação
8.941; Furação 5.337; Marcenaria 364; Usinagem CNC 308; Bordo 7.532.
Operações de células diferentes podem pertencer à mesma peça física.

## Regressão e reversão

`node tests/external-metrics/database.mjs` passou **120 verificações** em
PostgreSQL isolado. A suíte executa a nova função nos cenários de autorização,
setor/célula, deduplicação, sobreposição, B1, dimensões, formatos desconhecidos,
objetos malformados, campos irrelevantes grandes e ausência de escritas. A
resposta JSON inteira é comparada com a versão anterior em três períodos após
a reversão. A migração e a reversão rejeitam alterações inesperadas de fonte,
proprietário, configurações ou permissões.

`node tests/quality/dashboard-history-snapshot-equivalence.test.mjs` valida
separadamente dez pares de snapshots, incluindo NULL SQL/JSON, escalares,
arrays, campos ausentes/nulos e objetos com campos irrelevantes de 100 KB.

O rollback correspondente restaura exatamente o corpo anterior com hash
`9bededda72d29b1da82c79214a485e2b`; o candidato tem hash de corpo
`86644c55b9819cd53b7c4eafd9b7522d`. A reversão não modifica registros ou
evidências.

## Aplicação e postflight no banco real

O agente principal aplicou a migração pela integração Supabase, registrada com
a versão real **20261020162249**. O postflight confirmou o hash do corpo
`86644c55b9819cd53b7c4eafd9b7522d`, sem mudança do proprietário, ACL ou
configurações da função. Nenhum DDL adicional foi executado pelo agente que
realizou as medições e os testes locais.

Após a aplicação, o **RPC público** foi executado pelo agente principal com
`ROLE authenticated`, os claims de Embalagem e o cabeçalho LSM, no mesmo
intervalo 24/09/2026–19/10/2026. A chamada retornou em aproximadamente
**5,7 segundos de tempo de parede**, com o JSON de hash
`b164354cb5d18a22959da3f1ec9f9ce3`, exatamente igual ao candidato validado:
2.921 entradas, 573 grupos de corte, 8.941 peças físicas e 40.364 operações.

Esse postflight confirma o caminho público autenticado e a projeção histórica
real. As dez verificações isoladas de snapshots também passaram, sem consultas
ou escritas de produção por esse teste.

Uma nova aba real do LeoFlow, no mesmo perfil Embalagem/LSM, carregou o Painel
após a aplicação. O quadro **Acumulado do mês até a data selecionada** mostrou
**10/2026 · 40.364 peças · meta acumulada 83.216 peças**, sem o erro anterior do
histórico. O período diário permaneceu em 20/10/2026 com produção zero; os
volumes históricos não foram atribuídos artificialmente a esse dia. A captura
`published-monthly-dashboard.png` foi salva fora do Git no diretório de
evidências da tarefa. Esses totais entre células representam operações, como
informa a origem dos indicadores, e não 40.364 peças físicas distintas.

## Limite da API e segunda etapa de leitura

A conferência posterior do filtro **Mês** (01/10/2026–31/10/2026) ainda
reproduziu timeout. Os papéis `authenticated` e `authenticator` têm limite de
oito segundos. A configuração de vinte segundos da função privada não altera
o temporizador já iniciado pela requisição HTTP. Não foi aumentado o timeout
dos papéis nem do projeto.

As migrações reais `20261020164556` e `20261020165645` foram aplicadas em duas
etapas. A primeira antecipa a validação dos arrays e cria um índice parcial
somente para decisões processadas, completas e com resultado
`externally_completed`. A segunda mantém uma projeção privada dos dez campos
anteriores e cinco campos posteriores efetivamente usados. Ela não guarda
totais, resultados de autorização ou decisões novas de produção.

O trigger `AFTER INSERT OR UPDATE` atualiza a projeção na mesma transação da
fonte e a remove quando a decisão perde a elegibilidade. A FK remove somente
a projeção derivada quando a fonte é excluída. A tabela tem RLS e acesso
exclusivo do proprietário; não há privilégios para `anon`, `authenticated`,
`service_role` ou `PUBLIC`. Os guards também rejeitam concessões inesperadas
herdadas de privilégios padrão. A ausência de uma projeção mantém a leitura
original como fallback.

O preenchimento histórico foi executado em blocos de até mil decisões,
com `FOR SHARE OF decision SKIP LOCKED`, timeout de cinco segundos e
commit de cada bloco. Foram preenchidas 9.309 projeções; uma contagem separada
confirmou zero decisões elegíveis sem projeção. A estrutura ocupou 7.897.088
bytes nesse postflight. Nenhuma decisão, evidência, coleta ou produção foi
alterada. A revisão do protocolo de locks e a execução em banco isolado não
equivalem a um teste concorrente de duas sessões PostgreSQL.

Mesmo após essas etapas, o RPC público mensal mediu **8,373626 segundos SQL**
no perfil operacional, ainda acima do limite HTTP. Esse resultado preservou o
JSON completo (hash `bf279bbe990ea4e30d76d54d8122b70d`) e os mesmos 40.364
eventos por peça/etapa, mas não foi considerado recuperação do filtro mensal.
Alternativas de agrupamento das evidências e estreitamento da origem foram
descartadas após os probes de desempenho; elas não foram aplicadas nem entram
nas migrações entregues.

## Leitura coberta e postflight final

As duas fases seguintes foram aplicadas com versões reais **20261020172130**
e **20261020172417**. A fase preparatória acrescenta os campos de identidade,
raiz, prefixo de rota e contexto da própria decisão à projeção privada. O
trigger mantém esses campos na mesma transação e marca a projeção pronta.
Os guards verificam o trigger real habilitado, seu vínculo e configuração,
além da PK e da FK validada, não deferível e com exclusão em cascata. A função
pública de métricas permaneceu idêntica durante o preenchimento.

O preenchimento com `FOR SHARE SKIP LOCKED` confirmou 9.309 linhas prontas e
zero elegíveis pendentes. A estrutura derivada ocupou 17.252.352 bytes após
esse preenchimento; não foi criado um índice adicional sem consumidor.

A fase de consulta mantém a elegibilidade no ledger original. O índice
parcial fornece somente `id`, `import_id` e `piece_id`; os demais campos vêm
da projeção pronta. A origem completa é consultada quando falta a projeção
ou sua preparação ainda não terminou. A leitura física também usa a projeção
primeiro, com fallback e verificação de presença. Valores nulos legítimos
continuam nulos. Autorização, catálogo de rotas, deduplicação, evidências,
sobreposições, medidas e B1 continuam sendo avaliados na consulta.

O postflight do **RPC público**, com `ROLE authenticated`, perfil
Embalagem/LSM e `statement_timeout='8s'`, terminou em **6,876466 segundos
SQL** para 01/10/2026–31/10/2026. A resposta completa preservou exatamente o
hash `bf279bbe990ea4e30d76d54d8122b70d`, com 2.921 entradas, 573 grupos de
corte e todos os valores da tabela acima. O corpo aplicado tem MD5
`142b4f07c0b23767a31b42dd2cce853f`; proprietário, ACL e configurações foram
confirmados. Não houve mudança do limite de oito segundos dos papéis.

Na aba real do LeoFlow, o filtro **Mês / outubro de 2026 / Todas as células**
carregou os cards e gráficos sem erro de timeout. O volume exibido foi
40.364 operações em peças, meta vigente 130.768 peças e divisão por célula
coerente com o RPC. O atingimento ficou explicitamente **Sem base: CSV sem
turno informado**, preservando a ausência dessa informação no documento.
O gráfico de turnos manteve o volume em **Não informado no arquivo**.

As capturas `published-month-filter-dashboard.png` e
`published-month-filter-graphs.png`, junto ao JSON do postflight, ficam fora
do Git na pasta de evidências da tarefa. A aba do usuário com peças
selecionadas foi preservada; a conferência usou outra aba.

O conjunto final passou **263 verificações de banco isolado**, inclusive
cache ausente/incompleto, atualizações e invalidação pelo trigger, metadados
nulos, autorização, igualdade integral do JSON em seis períodos, guards
negativos e rollback em ordem. A suíte adicional passou dez casos e 43
assertions de snapshots; ESLint, revisão independente e diff check passaram.
As reversões são encadeadas: configuração de plano, consulta, metadados,
projeção e índice parcial.
Não houve teste sustentado de carga, prova de capacidade global ou teste
concorrente com duas sessões PostgreSQL.

## Configuração restrita de plano e última conferência

A variação entre planos e primeiras execuções ainda reproduziu timeout no
histórico diário. A versão **20261020173050** acrescentou
`plan_cache_mode=force_generic_plan` somente à função privada, mantendo seu
corpo `142b4f07c0b23767a31b42dd2cce853f`. Não altera o banco, os papéis ou o
modo de plano da sessão chamadora. A configuração é restaurada ao sair da
função, inclusive em exceções; isso foi testado com um chamador usando
`force_custom_plan`, em sucesso, erro de autorização e intervalo inválido.
O contrato está na [documentação de funções do PostgreSQL 17](https://www.postgresql.org/docs/17/sql-createfunction.html)
e na [documentação de planos preparados](https://www.postgresql.org/docs/17/runtime-config-query.html#GUC-PLAN-CACHE-MODE).

A primeira medição após alterar a configuração ainda atingiu o limite de oito
segundos; esse resultado foi preservado na evidência e não é contado como
sucesso. Depois da conferência real da interface, o último par de chamadas
sequenciais do RPC público, sob `ROLE authenticated` e limite de oito segundos,
confirmou:

| Recorte | Execução SQL | JSON integral |
| --- | ---: | --- |
| Mês: 01/10/2026–31/10/2026 | 5,320219 s | `bf279bbe990ea4e30d76d54d8122b70d` |
| Histórico diário: 24/09/2026–19/10/2026 | 4,318465 s | `b164354cb5d18a22959da3f1ec9f9ce3` |

As duas chamadas preservaram 2.921 entradas, 573 grupos de corte, 8.941 peças
distintas e 40.364 operações, com os mesmos campos de cobertura. O postflight
confirmou `plan_cache_mode=auto` fora da função e os dois papéis com timeout de
oito segundos. São observações pontuais; não estabelecem percentis de latência
ou capacidade sustentada, e não provam ausência de qualquer timeout sob carga.

Na interface real com a configuração final, o modo **Dia** carregou seu
acumulado de 40.364 operações e meta acumulada de 83.216 peças, enquanto o dia
20/10 permaneceu com zero apontamentos. O modo **Mês** também refez a consulta
e mostrou os cards e gráficos com 40.364 operações e meta de 130.768 peças.
O estado **Sem base** permaneceu onde o turno não é informado pelo CSV.
`published-daily-history-final.png` registra a tabela do modo diário.

## Concorrência das atualizações do Painel

A observação prolongada da página mostrou uma falha adicional na atualização
automática, mesmo após as duas chamadas SQL finais terem passado. O screenshot
`published-month-filter-poll-collision.png` registra o banner de erro posterior;
ele não é evidência de uma atualização bem-sucedida.

As quatro fontes principais tinham temporizadores de sessenta segundos,
e a atualização manual disparava todas juntas. Além disso, a recuperação
compartilhada e eventos de produção podiam invalidar essas consultas. O
tempo de uma chamada isolada não comprovava o comportamento durante essa
concorrência.

A agenda do Dashboard agora coloca suas fontes na mesma fila: produção,
metas/calendário, conclusões CSV, histórico diário, qualidade, andamento dos
lotes e limites dos anos. Cada fonte mantém seu intervalo anterior. A primeira
consulta prioriza produção e metas; as seguintes respeitam a ordem de chegada,
inclusive quando invalidações de coleta ou recuperação compartilhada coincidem
com os temporizadores. A atualização manual também percorre a fila e se junta
à consulta em curso com `cancelRefetch: false`.

A validação de identidade ocorre antes de entrar na fila, antes de iniciar a
requisição e depois da resposta. Leituras paginadas validam o contexto entre
páginas e propagam `AbortSignal`. O alvo corresponde à própria chave de cache:
uma mudança de modo com o mesmo intervalo CSV não cancela uma leitura ainda
válida; lotes operacionais e limites de anos não dependem do período visível.
Mudanças de usuário, permissões, setor ou alvo descartam tarefas antigas.

O último resultado confirmado continua disponível durante a atualização. O
botão de atualização impede apenas uma segunda cadeia manual simultânea;
os filtros continuam operacionais. Um erro real continua visível, suspende a
recuperação automática do CSV e permite nova tentativa manual. A agenda não
altera o polling de dez segundos do posto de trabalho.

A regressão focal passou em 71 testes de cinco suítes. Inclui fila com fontes
lentas, ciclo de sessenta segundos, invalidações sucessivas, atualização manual
durante leitura ativa, cancelamento entre páginas, troca de ator/setor/alvo,
chaves compartilhadas de lotes e anos, StrictMode e desmontagem da página.
O E2E adicional passou em dois cenários usando o App real e HTTP sintético:
máximo de uma requisição pesada ativa no escopo estável, filtros e último
volume utilizáveis durante espera, erro explícito e recuperação manual,
e descarte das tarefas do setor anterior. Esses testes não medem capacidade
do banco de produção. O acompanhamento da página publicada permanece uma
conferência separada, registrada nos artefatos da entrega.

A regressão de navegador conjunta passou em 18 testes, em 3,9 minutos,
incluindo o percurso pelo catálogo de 42 páginas, navegação lazy, importação
PCP com Worker real e 30.000 linhas e gestão produtiva. O rerun dos dois
cenários novos passou em 25,5 segundos; seu JSON persistido registra 64 HTTPs
sintéticos e máximo de uma requisição pesada ativa. ESLint, typecheck,
build com manifesto, limite de carregamento inicial e Secretlint passaram.

## Conferência publicada após a agenda de consultas

A PR 240 foi publicada no commit
`c88ade4069d6b50e221ad4f5566cc3ee608955f2`, confirmado em
`https://leoflow.net/build-info.json`. A regressão completa da fonte congelada
passou em **352 arquivos e 2.764 testes**. A primeira execução completa havia
começado antes do último ajuste de desmontagem e falhou em um teste novo; ela
foi preservada como falha e substituída, para a conclusão de validação, pelo
rerun integral posterior. Os 18 testes de navegador e o rerun dos dois cenários
de agendamento também passaram. A execução hospedada do GitHub não chegou a
iniciar por restrição de faturamento da conta; não é registrada como CI verde.

O primeiro carregamento diário real da versão publicada ainda falhou na
consulta histórica: o log de borda registrou HTTP 500 em aproximadamente
8.095 ms, com 8.054 ms no upstream. A consulta mensal seguinte retornou HTTP
200 em aproximadamente 7.908 ms, com 7.836 ms no upstream, próxima do limite de
oito segundos. Outra aba do usuário ainda executava o aplicativo anterior;
ela foi atualizada apenas depois de preservar as abas de consulta e suas
seleções. Mesmo com um único Painel aberto e a agenda nova, o primeiro
histórico diário voltou a falhar. Portanto, a existência de outra aba não
comprovou a causa integral do problema e a agenda não encerra o trabalho de
latência do RPC.

O modo mensal voltou a mostrar 40.364 operações por célula e os valores de
cobertura esperados. Esse resultado confirma o conteúdo, mas não comprova
estabilidade do carregamento inicial ou dos ciclos de atualização.

As candidatas adicionais de estreitamento de campos, redução de campos de
evidência e pré-validação em CTE preservaram o JSON integral, porém não
demonstraram ganho suficiente nas medições reais; não foram aplicadas. Uma
alternativa de inlining foi rejeitada pela análise do plano antes de executar,
por risco de multiplicar junções. Uma experiência de planejador restrita à
transação somente leitura também foi descartada após timeout. Nenhuma dessas
experiências alterou a função publicada, seus três parâmetros de configuração,
os papéis, a infraestrutura ou os registros de negócio.

## Derivação imutável dos snapshots e consulta tipada

A preparação foi aplicada pela integração Supabase como
`20261020184512_dashboard_snapshot_audit_projection`. Acrescenta oito campos à
projeção privada existente: prontidão, predicado estático nullable, os quatro
textos de lote/batch anterior e posterior e dois arrays `text[]` de etapas.
O helper é imutável, invoker, não estrito, com `search_path=pg_catalog` e execução
exclusiva do proprietário. Nenhuma autorização, total ou resultado B1 é
armazenado nessa derivação. A RPC 142 permaneceu intacta durante a preparação.

O trigger atualiza a derivação na mesma transação das entradas relevantes da
decisão e a remove quando a fonte perde elegibilidade. O preenchimento usa
`FOR SHARE OF decision SKIP LOCKED`, até mil linhas e timeout de cinco segundos
por bloco. Foram nove blocos de mil e um de 309; as execuções medidas ficaram
entre 0,241 e 1,321 segundos. Um bloco seguinte vazio foi acompanhado de uma
contagem independente: **9.309 prontas e zero decisões elegíveis pendentes**.
A estrutura ocupava 17.252.352 bytes nesse postflight.

A revisão encontrou uma diferença na primeira versão local do helper: os
cinco campos JSON da RPC anterior normalizam campos ausentes para JSON `null`.
O helper final preserva essa normalização e a lógica de três valores. O teste
autoritativo compara o predicado normalizado extraído do corpo 142 em 648
combinações: 105 `NULL`, 13 `TRUE`, 530 `FALSE` e zero diferenças. Inclui
limites inferiores e dimensões de arrays, ordem, duplicatas, elementos nulos,
JSON aninhado e escala numérica. A primeira prova temporária contra os campos
brutos foi superada por essa regressão versionada.

A fase de consulta foi aplicada como
`20261020184812_dashboard_typed_snapshot_audit`, com corpo MD5
`ce0f29d113797d32397756e9349cf6ab`. Linhas prontas transportam diretamente os
campos tipados e deixam de construir os dois objetos JSON de auditoria.
Ausência ou prontidão incompleta mantém o caminho original. `CASE` distingue
um predicado `NULL` de uma derivação não pronta. As quatro comparações com os
pais autorizados atuais continuam na consulta, assim como ownership de peça
e raiz, catálogo, evidências, leituras reais, sobreposição manual, origem e B1.
O prefixo de autorização e o trecho de `audit` até o retorno final permanecem
idênticos ao corpo 142.

O envelope da migração verifica novamente proprietário, ACLs de tabela e
colunas, RLS, ausência de policies inesperadas, PK/FK, binding e habilitação do
trigger e hashes/tipos dos helpers. A reversão restaura primeiro a RPC 142;
somente então a reversão da preparação pode retirar os oito campos derivados
e restaurar o trigger anterior. Os registros de negócio não são removidos.

Os dois probes read-only da candidata, executados como owner com claims
autenticados e os gates internos, mediram 3,826618 s no mês e 3,852392 s no
histórico. Eles não são o caminho HTTP público. Após a aplicação, o **RPC
público sob `ROLE authenticated` e limite externo de oito segundos** confirmou:

| Recorte | Execução SQL | JSON integral |
| --- | ---: | --- |
| Mês: 01/10/2026–31/10/2026 | 3,866176 s | `bf279bbe990ea4e30d76d54d8122b70d` |
| Histórico diário: 24/09/2026–19/10/2026 | 3,718662 s | `b164354cb5d18a22959da3f1ec9f9ce3` |

Os dois JSONs preservaram as 2.921 entradas, os 573 grupos de corte e todos os
valores de cobertura registrados neste documento. O postflight confirmou os
mesmos owner, ACL e três configurações da função; os papéis continuam com
oito segundos. Não houve upgrade, reinício, ajuste global de memória ou
alteração do limite de requisição.

A regressão integrada e sua execução independente passaram em **377 checks**,
incluindo JSON completo em seis períodos, cache pronto/ausente/não pronto,
invalidação atômica, atualização de dados vivos, drift negativo e reversões.
A conferência do navegador e seus ciclos automáticos é uma evidência separada
dessas chamadas pontuais.

A fixture final carrega as duas migrações e reversões oficiais. Ela executa a
transação B completa uma vez e retira somente o `BEGIN`/`COMMIT` externo das
cópias usadas em cenários já transacionados. Esse conjunto final passou em
**381 checks**, com ESLint e diff check aprovados. Os rascunhos de candidata e
reversão foram removidos, evitando uma fonte paralela à migração publicada.

No navegador real, o primeiro carregamento diário às 15:49:39 mostrou o
acumulado de 40.364 operações e meta 83.216, sem erro. O log de borda do mesmo
workspace confirmou a consulta histórica inicial e dois ciclos automáticos
seguintes, todos HTTP 200: 3.783, 3.789 e 3.725 ms de tempo total de origem,
com 3.743, 3.743 e 3.681 ms no upstream. As leituras independentes do próprio
dia também retornaram HTTP 200. Não foram executados probes pesados de SQL
em paralelo à observação desses ciclos.

O filtro mensal foi restaurado para outubro de 2026, todos os turnos e todas
as células. A carga inicial e dois ciclos automáticos seguintes retornaram
HTTP 200, com 3.888, 4.096 e 4.266 ms de tempo total de origem (3.840, 4.073 e
4.207 ms no upstream). A interface manteve o volume de 40.364 operações,
meta mensal 130.768 e atingimento sem base quando o CSV não informa turno.
A captura final `published-month-filter-dashboard.png` e os logs limitados
dessas janelas ficam na pasta externa de evidências. São seis observações
históricas/mensais de atualização, sem constituir teste sustentado de carga.
