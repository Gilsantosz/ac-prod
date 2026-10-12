# Pessoas, metas e planejamento industrial — 12/10/2026

## Diagnóstico

A Visão geral aguardava cadastro e metas em sequência, consultava metas novamente para os indicadores e reconstruía a capacidade em três pontos. `gcTime:0` descartava resultados a cada navegação, e o polling de 15 segundos repetia o cadastro completo. O histórico do banco mostrou média de 24,98 ms em 2.919 chamadas predominantes de `get_hr_workspace_v1` e 21,01 ms em 33 leituras da fonte; esses valores não incluem transporte/renderização.

O cadastro agora chega independentemente das metas e do PCP. As consultas de metas compartilham identidade de conta, setor, geração, usuário, autorização e período. Há retenção breve em memória, cancelamento e limpeza de autoridade antiga, atualização manual e polling de 60 segundos sem segundo plano. A Visão geral calcula capacidade uma vez quando a fonte canônica está confirmada.

Na fixture controlada de 43 pessoas, 1.290 jornadas e 10.320 horas, a mediana de três execuções passou de 196,29 para 21,37 ms na disponibilização do cadastro e de 254,33 para 81,64 ms no cálculo das projeções (3 → 1). Transporte sintético: cadastro 20 ms, metas 80 ms. Isso evidencia a remoção de trabalho repetido; não é medição de latência em produção nem garantia de SLO.

## Metas, referências e cenários

As metas vêm exclusivamente do motor produtivo já utilizado pelo sistema: célula, turno, unidade, data, histórico e calendário. A origem pode ser aberta em Células, Máquinas e Metas com o mesmo recorte. Edições e eventos de metas invalidam o contexto de Pessoas e a comparação.

A fonte LSM preserva 38 abas originais. Edições em capacidade, demanda, cenários, roteiros, custos e parâmetros são overrides versionados, com revisão otimista, auditoria e recibos idempotentes. Células usam UUID do cadastro; aliases somente resolvem vínculo único. A unidade pode ser inferida de uma meta única, com identificação explícita, ou cadastrada na referência. Ambiguidade, sobreposição e falta de vigência permanecem lacunas.

Fonte, linha, modelo e cenário têm controles de participação no planejamento. Pausar não apaga registros nem metas. Bloqueios legais de cobertura existentes continuam protegidos. Cenários pausados não entram na comparação; mudar apenas a inclusão não exige refazer uma simulação antiga, enquanto editar suas hipóteses continua exigindo versões atuais.

Capacidade mensal é uma estimativa de referência, calculada dos inputs, não do resultado em cache da planilha. Meses parciais não são comparados à capacidade de mês inteiro. A previsão diária exige jornadas individuais e modelos válidos; o banco atual ainda não possui jornadas ou modelos nativos de capacidade. Essa ausência é mostrada como informação indisponível.

## Trabalho em equipe e divisão opcional de metas

Embalagem tem referência inicial de equipe com nove pessoas, conforme informação do usuário. O editor nativo oferece pontos de composição e taxa conjunta por hora, sem JSON manual. O motor considera jornadas simultâneas e os pontos cadastrados; não extrapola uma produção individual a partir do total coletivo.

O usuário pode escolher meta coletiva ou divisão igual entre participantes. A divisão mantém o total da meta e a granularidade da unidade; restos inteiros são distribuídos de modo determinístico. Na referência mensal usa alocações vigentes e exclui férias aprovadas, mantendo a distribuição como planejamento a conferir. Na previsão diária usa participantes com jornada disponível. Produção registrada nunca é dividida ou repetida por pessoa.

Indicadores distintos: atingimento = produzido/meta; produtividade da equipe = produzido/horas efetivas da equipe; produtividade do trabalho = produzido/soma das horas de trabalho. Exemplo pedagógico: 900 peças, nove pessoas e oito horas simultâneas produzem 112,5 peças por hora da equipe e 12,5 peças por pessoa-hora. Ambos são indicadores coletivos, sem atribuição individual de peças.

## Referências técnicas consultadas

- [Microsoft — capacidade finita e ativação por plano/recurso](https://learn.microsoft.com/en-us/dynamics365/supply-chain/master-planning/planning-optimization/finite-capacity): capacidade vinculada ao período, recursos e restrições habilitadas.
- [Microsoft — recursos produtivos e grupos](https://learn.microsoft.com/en-us/dynamics365/supply-chain/production-control/operations-resources): recursos, capacidade e agrupamento das operações.
- [Odoo — centros de trabalho](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/manufacturing/advanced_configuration/using_work_centers.html): jornadas, eficiência, unidades e capacidades específicas.
- [BLS — produtividade](https://www.bls.gov/productivity/): produção e horas de trabalho são grandezas distintas; produção por hora não estabelece atribuição individual.
- [TanStack Query — padrões de cache e atualização](https://tanstack.com/query/latest/docs/framework/react/guides/important-defaults): separar retenção, frescor e gatilhos de refetch.
- [Supabase — RLS](https://supabase.com/docs/guides/database/postgres/row-level-security): autorização por operação, grants e escopo permanecem no servidor.

As escolhas acima são adaptações ao domínio real do LeoFlow. Não são cópias de funcionalidades de outro ERP nem homologação automática de taxas, jornadas ou férias.

## Banco e reversibilidade

Migração aditiva `20261012170013_people_industrial_planning_controls.sql`, SHA-256 `9932e5e43b9c25f1693dba862f7e989a6a4431b9adeec8ed15482fd18c488dea`. PostgreSQL 17 isolado passou em 133 verificações da base, 38 da origem, 36 de concorrência existentes e 121 dos novos controles. O rollback desabilita comandos/readiness e preserva originais, flags, overrides, auditoria, recibos e ledger; primeiro reverta o frontend.

Aplicada em `ac-prod/uozuzdfvnufsjsonswag`, registro remoto `20261012173615/people_industrial_planning_controls`. A ferramenta gera a versão remota; o arquivo local mantém a versão original do CLI. Pós-aplicação: 43 colaboradores preservados, fingerprint de fonte `ab6bd4862d1ea3ce81347f73ceaa5200` inalterado, fonte revisão 1 sem overrides, RLS mantida, RPC sem execução anônima. Leitura real com perfil autorizado retornou readiness, nove referências industriais e cadastro de 43 pessoas; aprovação de férias permanece indisponível. Comparação dos advisors de segurança sem novo apontamento; apontamentos anteriores não são resultado desta mudança.

## Validação da aplicação

305 verificações unitárias/de integração em 24 arquivos passaram, incluindo 32 casos dos controles industriais. Os 17 fluxos de navegador passaram com RPCs sintéticos na versão compilada: 16 na rodada completa e o caso da coluna de cobertura corrigido e repetido com os dois fluxos novos (3/3). ESLint, TypeScript e build público passaram. O banco PostgreSQL 17 foi validado separadamente com testes de autenticação, escopo, revisão, idempotência e concorrência; o navegador sintético não comprova sozinho a persistência em produção.

A rodada completa exigida pelo workflow passou em 1.824 testes de 253 arquivos. Também passaram 18 verificações do banco de rastreabilidade de lotes, 66 do ciclo de alertas, o contrato estático de rollout, sintaxe dos quatro módulos do Worker, audit de dependências de produção (zero vulnerabilidades) e scanner de segredos. A distinção visual de taxa por hora da equipe/pessoa-hora foi validada novamente nos 39 testes dos dois componentes afetados. O CI de Pessoas foi atualizado para executar os novos testes funcionais e de concorrência nas próximas execuções.

Na PR 176, os jobs do GitHub Actions não iniciaram por cobrança/limite de gastos da conta, conforme anotação dos runs 38285631600 e 38285631713. As validações acima foram locais; o build do Cloudflare é independente e sua entrega deve ser comprovada pelo SHA servido e pela igualdade dos assets.
