# Pessoas: cadastro coletivo, férias e absenteísmo — 22/11/2026

Alteração baseada na main `a2c8b439d395759d9ca1948f717396a9305a888e`, PR #420.

## Comportamento entregue

- Alocação e jornada permitem buscar por nome/matrícula e selecionar até 100 colaboradores. Condições comuns são aplicadas a cada vínculo; a jornada usa a alocação vigente de cada pessoa na data, célula e turno informados.
- Planejamento de férias aceita período coletivo ou datas por colaborador. A prévia considera as propostas selecionadas em conjunto; a aprovação continua restrita ao perfil autorizado.
- Férias em andamento aparecem em azul claro, concluídas em verde, a aprovar em amarelo e aprovadas em laranja. As situações em andamento/concluída acompanham as datas no horário de Brasília.
- Ausências exibe taxa de absenteísmo, horas de faltas, horas previstas sem férias, colaboradores/ocorrências, afastamentos e férias, com detalhamento por célula/turno e por dia. Período, célula, turno, colaborador, situação e busca delimitam os dados.
- Taxa = horas de faltas / horas previstas sem férias × 100. Pausas são descontadas; afastamentos e férias aparecem separadamente; intervalos sobrepostos não duplicam horas. Escalas, vínculos ou classificação insuficientes produzem informação indisponível, sem presumir 0%.

## Persistência

A migração aditiva `20261122223000_people_bulk_create_v1.sql` cria uma RPC autenticada. Cada grupo é salvo em uma transação: qualquer erro desfaz o grupo inteiro. A chave de requisição permite repetir um envio sem duplicação. Os comandos individuais existentes continuam responsáveis por permissão, setor, supervisão, conflitos e auditoria. Grupos concorrentes adquirem os bloqueios das pessoas em ordem estável.

O serviço do cliente confere setor, conta, geração do contexto, requisição e todos os registros devolvidos. Formulários preservam a seleção e os dados após falha.

## Validação local antes da publicação

| Verificação | Resultado |
| --- | --- |
| Suíte unitária geral | 579 arquivos e 5.096 testes executados; 5.094 passaram inicialmente, dois excederam 5 s no arquivo preexistente de reposição |
| Repetição focal final | 40 testes aprovados em seis arquivos, incluindo todo o arquivo de reposição e a nova verificação numérica dos cartões; limite local de 15 s, sem alterar o limite do CI ou o código de reposição |
| Navegador Chromium | 38 cenários aprovados: 37 na regressão e o cenário de carregamento repetido após ajustar a expectativa para a nova consulta de jornadas em Ausências |
| Banco PGlite | 328 verificações aprovadas, incluindo 23 novas para grupos, rollback, repetição, autorização e escopo |
| PostgreSQL 17 local | 333 verificações aprovadas, incluindo 28 do grupo e cinco verificações adicionais com duas sessões independentes |
| Compilação e verificações estáticas | Build Vite/PWA, lint, tipos, orçamento de carregamento e auditoria de rollout aprovados |
| Filtros de absenteísmo | 52 testes focais aprovados após a revisão: matrícula, nome sem acentos, situação e falta após a meia-noite de uma jornada noturna |

Nos testes de concorrência, um grupo com colaboradores em ordem inversa espera a transação ativa e conclui; duas chamadas com a mesma requisição retornam os mesmos registros, sem duplicação. O PostgreSQL foi iniciado em diretório/socket temporários e encerrado ao final.

O teste de carregamento preserva três páginas de controle leves; Ausências consulta jornadas para os indicadores e não consulta metas de produção; a página de capacidade consulta ambas. O teste numérico verifica 25%/4 h no componente e 3,13%/12 h no navegador, a partir de dados sintéticos.

O cálculo usa todos os intervalos autorizados da pessoa, sem reduzir a origem aos IDs visíveis na tabela. A listagem usa nome e matrícula e inclui a jornada completa da data operacional selecionada. O resumo de horas e os indicadores compartilham a mesma projeção. O contrato de produção já inclui a madrugada seguinte na leitura de ausências; a conferência foi somente de leitura.

### Comandos reproduzíveis

```sh
npm run test:unit -- --maxWorkers=2 --minWorkers=1
npm run test:unit -- src/pages/OrderConsultation.replacements.test.jsx src/components/people/PeopleBulkEditing.test.jsx src/pages/people/Absences.reference.test.jsx src/components/people/PeopleControlLoading.test.jsx src/lib/peopleAbsenteeism.test.js src/lib/peopleBulkService.test.js --maxWorkers=1 --minWorkers=1 --testTimeout=15000
node tests/hr/bulk-create.mjs
HR_TEST_PEOPLE_BULK=true node tests/hr/postgres.mjs
npm run test:e2e -- tests/e2e/people-bulk-absenteeism.spec.js tests/e2e/block3-vacation-references.spec.js tests/e2e/people-capacity.spec.js --workers=1
npm run lint
npm run typecheck
npm run build -- --manifest
npm run check:page-loading
python3 scripts/audit_collection_rollout.py --repo .
```

As consultas do navegador foram interceptadas por uma massa sintética. A chave usada no servidor local foi `sb_publishable_fixture`; nenhum cadastro operacional real foi criado para testar. A origem Supabase permitida pela CSP foi usada apenas para que o navegador pudesse executar as requisições interceptadas.

### Conferência visual

| Fluxo | Computador, 1440 px | Celular, 390 px |
| --- | --- | --- |
| Alocação coletiva | [Imagem](alocacao-1440.png) | [Imagem](alocacao-390.png) |
| Férias coletivas | [Imagem](ferias-coletivas-1440.png) | [Imagem](ferias-coletivas-390.png) |
| Absenteísmo | [Imagem](absenteismo-1440.png) | [Imagem](absenteismo-390.png) |

Os testes verificam a rolagem dos formulários e ausência de transbordamento horizontal. A validação móvel foi feita em viewport de celular no Chromium; não foi usado aparelho físico.
