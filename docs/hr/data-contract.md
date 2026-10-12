# Pessoas e capacidade — contrato de dados e liberação

## Identidade confirmada e limites desta implementação

O repositório é `Gilsantosz/ac-prod`, produto LeoFlow, base `d872b5c3001d944c97286b29fabfa323bd9a2687`. A auditoria somente de leitura em 12/10/2026 confirmou o projeto Supabase `ac-prod`, referência `uozuzdfvnufsjsonswag`, PostgreSQL 17.6.1.127. Esse estado é uma observação da auditoria, não prova de publicação desta alteração.

A migração aditiva é `supabase/migrations/20261012043208_people_capacity_pilot.sql`. Nenhum colaborador real, concessão real, saldo real, permissão de RH real ou agenda real foi criado pelos testes. Os testes executam somente bases isoladas com dados sintéticos. A implantação e sua conferência devem usar o fluxo de publicação do repositório; este documento não autoriza DDL manual em produção.

O módulo utiliza Supabase/PostgreSQL do LeoFlow. Não incorpora o aplicativo externo em iframe e não cria banco Firebase, D1 ou outra fonte operacional. Metas, células, máquinas e credenciais continuam nas fontes existentes. Capacidade prevista não altera capacidade nominal, meta aprovada, produção realizada, OEE ou planos PCP automaticamente.

## Mapeamento para o sistema existente

| Fonte confirmada | Uso no módulo | Proteção |
| --- | --- | --- |
| `profiles` | Perfil de acesso e permissões explícitas | `role='admin'` não concede acesso de RH ou aprovação de férias |
| `operators`, `sector_operators` | Vínculo opcional com um operador existente | Somente `id` e `name` na lista para RH; nunca copiar `registration`, PIN ou `credential_hash` |
| `sectors`, `sector_profiles` | Setor selecionado e autorização do perfil | Cabeçalho obrigatório `x-client-info: acprod-workspace/1/<UUID>`; contexto validado no servidor |
| `cells`, `sector_cells` | Célula canônica e sua propriedade de setor | `cell_id` determina `cell_name`; o nome enviado deve coincidir |
| `production_machines` | Recurso opcional da lotação/modelo | Máquina deve pertencer à célula e ao workspace existente |
| `production_daily_goals`, `workday_calendar` | Meta vigente e calendário produtivo do domínio existente | A camada de serviço usa o histórico canônico; o calendário produtivo não substitui feriados, DSR ou instrumento de RH |
| `occurrences` | Ligação explícita futura com ocorrência MES | Uma ausência não cria automaticamente uma parada de máquina |

`public.ws_data_*` e `sector_workspace.*` são views existentes com `security_invoker=true` e `security_barrier=true`. As 19 tabelas novas `public.hr_*` têm RLS habilitada e acesso direto revogado de `anon`/`authenticated`/`PUBLIC`. Não se devem criar grants diretos para contornar a API. Sem políticas permissivas, até um grant acidental de leitura continua fechado pela RLS.

## Identidade de pessoa, vínculos e autorização

`hr_employees.id` é a identidade corporativa imutável da pessoa, independente do login operacional. `corporate_id`, quando informado, exige `employer_id` e é único dentro desse empregador. O sistema não tenta identificar uma pessoa por nome. Os vínculos opcionais `operator_id` e `profile_id` são únicos e conferidos no setor; nenhuma credencial é armazenada no cadastro de RH.

`hr_employments` armazena contrato, empregador, admissão/desligamento, regime, calendário, CCT e versão das regras. `hr_allocations` registra célula, turno, máquina, intervalo de vigência e fração da lotação. `hr_employee_sectors` preserva autorização atual/histórica ao transferir uma pessoa, sem trocar seu UUID ou reescrever eventos antigos.

Para vincular uma identidade existente a outro setor, `employee_sector/save {employee_id}` exige `manage_hr_records=true`, acesso ao setor de origem e acesso ao setor selecionado. Não faz concessão automática de escopo, transferência de lotação ou união por semelhança de nomes. O comando é auditado e idempotente.

Permissões corporativas em `profiles.permissions`:

| Chave | Capacidade efetiva |
| --- | --- |
| `manage_hr_records` | Dados cadastrais/contratuais, períodos e solicitações de férias, importação e tipos restritos de afastamento |
| `approve_vacations` | Aprovação oficial, adicional ao acesso de RH e às homologações; isoladamente não autoriza conceder férias |
| `manage_people_schedules` | Lotação, escalas, qualificações, modelos, cenários e ausências operacionais permitidas |
| `view_people_capacity` | Projeção operacional por células autorizadas; `false` explícito é respeitado |
| `manage_people_configuration` | Configuração neutra do piloto para administrador; `false` explícito desabilita essa capacidade |

A leitura operacional pode herdar a capacidade existente `view_dashboards` ou o papel técnico `admin` quando `view_people_capacity` não está definida. Essas permissões não concedem RH. A configuração neutra segue o administrador existente, mas homologação e ativação oficial exigem também permissões explícitas de RH e aprovação. Nenhum grant sensível é semeado para usuários reais pela migração.

## APIs únicas

### Leitura

`public.get_hr_workspace_v1(p_from date, p_to date)` retorna um snapshot com janela de até 730 dias:

```text
sector_id, revision, updated_at, from, to,
config, permissions,
employees, employers, calendars, employments, allocations, schedules,
skills, employee_skills, vacation_periods, vacations, absences,
capacity_models, scenarios, import_batches, operators, profiles
```

As chaves de `permissions` são `manage_hr_records`, `approve_vacations`, `manage_schedules`, `view_capacity` e `manage_configuration`. Arrays fora da autorização são vazios. Administrador técnico sem RH não recebe dados de contratos, empregadores, períodos ou importações. Gestor de escalas recebe apenas os IDs de contrato/pessoa para criar jornadas e lotações, sem admissão, regime ou CCT. A projeção operacional de pessoas é somente `id`, `name`, `active`, `revision`; ausências mostram disponibilidade e tipo genérico `ausencia`, sem justificativa médica.

O RH recebe todas as parcelas de férias de origem local, inclusive fora da janela, para avaliar fracionamento e histórico. Parcelas de origem estrangeira continuam mínimas e temporais; nesse caso `vacation_periods.legal_context_complete=false` sinaliza que a prévia local precisa de revisão de RH. O servidor de aprovação sempre valida as parcelas canônicas globais. Cada férias traz `timezone` do respectivo empregador para converter suas datas civis em intervalos operacionais.

Intervalos oficiais de férias e ausências da mesma pessoa são considerados globalmente, inclusive quando registrados em outro setor. Fora do setor de origem, mesmo o RH local recebe apenas o intervalo mínimo, sem motivo, empregador ou dados da célula externa. A revisão do workspace e a outbox são atualizadas em todos os setores autorizados da pessoa quando esses intervalos mudam.

Escalas são selecionadas por data civil, incluindo o dia anterior à janela para turnos noturnos. Escalas iniciadas no último dia permanecem completas. Ausências são recortadas conservadoramente no fuso do empregador; o domínio faz a interseção exata com a escala e com os intervalos de pausa. Não existe substituição por cortes à meia-noite UTC.

### Comandos

```text
public.hr_command_v1(
  p_request_id uuid,
  p_entity text,
  p_operation text,
  p_payload jsonb,
  p_expected_revision integer
)
```

Resultado usual: `{entity, record, revision, request_id}`. Campos inesperados são rejeitados; não são ignorados. Identidade, timestamps, ator, revisão, resultado de validação legal e saldos são controlados pelo servidor. Para criação, `expected_revision=0`. Para edição, deve ser a revisão do registro lido. Uma revisão antiga produz `HR_STALE_REVISION`, sem sobrescrever alterações atuais.

| Entidade | Operações | Campos principais aceitos |
| --- | --- | --- |
| `employee` | `save` | nome, identificação corporativa/empregador, links opcionais de credenciais existentes, ativo, origem |
| `employer` | `save` | nome, estabelecimento, registro corporativo, fuso, calendário, CCT, validação |
| `calendar` | `save` | nome, fuso, dias explícitos, origem e validação |
| `employment` | `save` | pessoa, empregador, admissão/desligamento, status, regime, calendário, CCT, versão das regras |
| `allocation` | `save` | contrato/pessoa, célula, turno, máquina, vigência, fração |
| `schedule` | `save` | contrato/pessoa, lotação, célula, turno, data civil, início/fim, pausas exatas e origem |
| `skill`, `employee_skill` | `save` | qualificação, criticidade, pessoa, vigência, validação e origem |
| `vacation_period` | `save` | contrato/pessoa, aquisição, prazo concessivo, direito reconciliado, origem e regras |
| `vacation` | `save`, `transition`, `cancel` | contrato/pessoa/período, datas, estado, abono, consentimento, aviso, pagamento realizado, retorno e fatos históricos |
| `absence` | `save`, `close`, `cancel` | contrato/pessoa, célula/lotação, intervalo, tipo, estado, previsão/retorno real e origem |
| `capacity_model` | `save` | célula/turno/recurso/unidade, modelo, coeficiente/curva, limites, pessoas mínimas, qualificações e evidência de calibração |
| `scenario` | `save`, `archive` | nome, premissas, resultados, versões de entrada, justificativa e estado |
| `import_batch` | `save`, `apply` | hash, origem, versão do importador, mapeamento; `apply` recebe linhas conferidas |
| `employee_sector` | `save` | `employee_id` existente; destino vem do contexto validado |
| `config` | `save` | piloto, ativação oficial e três homologações |

O SQL é a whitelist definitiva, inclusive campos opcionais. Turnos canônicos são `1º Turno`, `2º Turno`, `3º Turno`; aliases `1/2/3` são normalizados. `under_review` de férias normaliza para `in_review`; `open` de ausência normaliza para `confirmed`. Para afastamento, fim desconhecido permanece nulo. Para falta parcial/falta, o fim é obrigatório.

Escalas aceitam `break_intervals:[{starts_at,ends_at}]` e o alias de transporte `{start,end}`. Pausas devem estar dentro da escala, não se sobrepor, e somar `break_minutes`. Uma duração de pausa positiva sem intervalos exatos é rejeitada. A data civil deve coincidir com o início no fuso do empregador; a lotação deve estar vigente. Duas escalas da mesma pessoa não podem ocupar simultaneamente o mesmo instante, inclusive em setores diferentes.

## Aprovação oficial e razão de saldos

`official_approvals_enabled`, `rules_homologated`, `calendar_homologated` e `balances_homologated` nascem `false`. A funcionalidade de aprovação está implementada, porém fecha por padrão até o RH homologar os dados e o administrador habilitar o fluxo com permissões explícitas.

A implementação oficial cobre férias individuais CLT gerais. Regimes especiais, contratos sem calendário/CCT, saldos desconhecidos, direitos projetados ou regra sem versão ficam pendentes de revisão. Não se presume 30 dias. Direito zero é um valor válido distinto de saldo desconhecido.

A validação transacional exige contrato ativo validado, empregador validado, fuso consistente, CCT e regra versionadas, período homologado e aquisição completa. Confere prazo concessivo inclusivo, até três fragmentos, um de pelo menos 14 dias e demais de pelo menos cinco, consentimento quando fracionado, aviso de pelo menos 30 dias, abono de no máximo um terço com pedido até 15 dias antes do fim aquisitivo, calendário explícito e restrição de início nos dois dias anteriores a feriado/DSR. Feriados e repousos dos três dias relevantes devem estar declarados; não são inferidos de finais de semana. A regra geral está fundamentada nos artigos 134, 135, 143 e 145 da [CLT consolidada da Câmara](https://www2.camara.leg.br/legin/fed/declei/1940-1949/decreto-lei-5452-1-maio-1943-415500-normaatualizada-pe.html). O instrumento aplicável de cada empregador continua sujeito à homologação específica.

Pagamento pendente ou atrasado aparece separado do direito de concessão, sem declarar automaticamente uma dobra jurídica. `payment_date` significa pagamento realizado; uma data futura é rejeitada. Aprovar sem esse campo é possível e gera `pending`/`late` conforme o prazo. Importações de fatos antigos não recebem retroativamente o estado oficial `approved`.

`hr_vacation_ledger` mantém movimentos imutáveis de crédito, ajuste, reserva, consumo, liberação e abono com chave de operação única. Aprovação reserva; conclusão consome; alteração/cancelamento reconhece primeiro dias já gozados e libera somente o futuro. Abono pago não retorna ao saldo por cancelamento. Crédito e ajustes não podem reduzir direito abaixo do comprometido. Registros projetados não criam crédito disponível.

Os comandos serializam request key, pessoa e workspaces em ordem determinística, relendo revisões e saldos após esperar. A cobertura bloqueante é conferida no servidor com as escalas, pausas, férias, ausências, qualificações e modelos canônicos. Um modelo de máquina considera apenas a lotação vigente naquela máquina; um operador de outra máquina não atende sua cobertura. Modelos bloqueantes exigem calibração validada e nascem desativados para essa finalidade.

Alterar, concluir ou cancelar uma concessão oficial exige também `approve_vacations`; acesso cadastral de RH isolado permite planejamento e solicitações pendentes. Replay não restaura permissões revogadas: o servidor revalida propósito e escopo atuais depois das esperas, inclusive nos helpers de vínculo de setor e importação. Ausência/qualificação operacional sem célula informada ainda exige que a pessoa esteja em lotação/escala autorizada na janela pertinente.

## Importação assistida

```json
{
  "file_hash": "SHA256 hexadecimal de 64 caracteres",
  "source": "origem estável com aba, entidade e coorte explicitamente selecionadas",
  "importer_version": "leoflow-hr-v1",
  "mapping": { "campos": "colunas conferidas", "empresa": "seleção explícita", "setor": "seleção explícita" },
  "rows": [
    { "source_key": "chave estável da linha", "entity": "employee", "payload": { "name": "Exemplo sintético" }, "expected_revision": 0 },
    { "source_key": "contrato da linha", "entity": "employment", "employee_source_key": "chave estável da linha", "payload": { "status": "pending" }, "expected_revision": 0 }
  ]
}
```

O ator e o setor não vêm de contadores do navegador. Limites: 500 linhas e 512 KiB por lote. Lotes maiores devem ser divididos pela UI com origem estável por coorte; o servidor rejeita excesso, nunca trunca. Referências `employee_source_key`, `employment_source_key`, `period_source_key` resolvem linhas anteriores. Identificadores existentes exigem correspondência explícita; nenhuma união por nome é feita.

Cada linha usa o mesmo comando tipado em uma subtransação, com request ID derivado determinístico. O resultado informa `imported`, `pending` ou `rejected`, ID/revisão quando gravado, e código do impedimento. Contagens são calculadas pelo servidor. Sucesso parcial fica visível e auditável. Replay exato do arquivo/origem/versão devolve o recibo; mudar o conteúdo ou o mapeamento com essa mesma identidade causa conflito. A origem inclui aba/entidade/departamento para permitir importar diversas coortes do mesmo arquivo sem colisão.

Contratos, períodos, calendários, modelos e qualificações importados ficam pendentes de validação. Férias aprovadas/concluídas no legado são preservadas como fatos históricos com estado original e revisão de conformidade, em vez de se tornarem concessões oficiais automaticamente. Prévia e seleção explícita precedem qualquer importação real.

## Privacidade, auditoria e limitações

Não há coluna CID, diagnóstico, atestado ou documento médico no piloto. O módulo não recebe uploads clínicos e não divulga justificativas em painéis, ranking, Telegram, PCP ou eventos de realtime. Um futuro fluxo documental exige política de finalidade, acesso, retenção e bucket privado antes de receber esse material. A tabela de ligação com ocorrência existe para relação explícita; isso não cria incidente MES ou parada automaticamente.

Recibos, versões anteriores/atuais dos registros, resultados mínimos de importação e outbox estão em `private.hr_*`, com RLS e grants revogados. A auditoria de RH não é copiada para a auditoria operacional genérica, evitando leitura por administrador sem finalidade de RH. A outbox contém IDs e revisões, sem dados pessoais completos; não é incluída em publicação ampla de realtime. A leitura periódica usa o snapshot protegido.

Não foi demonstrado SLO de dois segundos, capacidade global, sustentação em carga real ou latência p95. Aprovação serializada de cobertura é uma garantia de consistência, não uma promessa de desempenho sob volume real. O retorno real de afastamento aberto deve ser registrado explicitamente; previsão não fecha disponibilidade automaticamente.

## Verificação reproduzível

```sh
node tests/hr/database.mjs
bash scripts/test-people-postgres-db.sh
```

O primeiro comando usa PGlite sem rede. O segundo inicia PostgreSQL >=17 próprio em `/private/tmp/leoflow-hr-postgres-*/socket`, sem listener TCP, e sempre encerra o servidor. Reutiliza a mesma fixture/API e executa disputas de transações em duas sessões: saldo, cobertura, replay, dupla jornada entre setores e importação contra edição. Espera e commit são forçados para evitar um teste apenas sequencial.

Em CI, os campos separados `HR_TEST_PGHOST`, `HR_TEST_PGPORT`, `HR_TEST_PGUSER`, `HR_TEST_PGPASSWORD`, `HR_TEST_PGDATABASE` são permitidos somente com `CI=true`, host local, banco `hr_fixture`, usuário `hr_test_owner`, PostgreSQL >=17 e banco vazio sem tabelas/roles da aplicação. O modo opcional `HR_TEST_PGURL` mantém as mesmas restrições, porém o workflow usa campos separados. Nenhuma variável de conexão do LeoFlow é lida. Use somente a credencial sintética do serviço PostgreSQL 17 do job.

Os testes incluem grants/RLS, falta de RH do administrador técnico, isolamento de células/setores, projeção mínima, jornadas/pausas, revisão otimista, concessão e ledger, máquina específica, importação parcial/replay e rollback preservando registros. Os testes não homologam CCT, calendário, documentos, direito ou saldo de nenhum empregado real.

`tests/hr/import-shape.mjs`, quando invocado localmente com `HR_TEST_IMPORT_FIXTURE`, valida a forma de um lote normalizado já conferido na mesma API de importação. Substitui nomes e IDs por identidades sintéticas em memória, mantém vínculos/datas/estados e relata somente contagens/códigos e resultado do replay. Nenhum conteúdo privado é copiado para Git ou log. Esse teste de forma não confirma identidade, dados legais ou saldo da fonte real.

## Gate de publicação

`public.get_people_capacity_release_state()` é um RPC sem dados de negócio, `SECURITY INVOKER`, executável por `anon`/`authenticated`. Retorna somente `migration_version=20261012043208`, `release_version=20261012_people_capacity_v1` e `schema_ready`, baseado na existência das 19 tabelas com RLS e execução das APIs. Não retorna setor, configuração ou permissão de RH. O workflow de deploy deve exigir esses marcadores e prontidão antes de publicar o frontend dependente. A leitura de dados de RH continua negada ao usuário anônimo, mesmo quando esse marcador é público. O rollback revoga comandos e faz `schema_ready=false`, impedindo novo deploy incompatível.

## Rollback e retomada

`supabase/rollbacks/20261012043208_people_capacity_pilot.sql` fecha o piloto e concessão oficial, incrementa revisões, emite outbox mínima e revoga execução dos comandos. Preserva pessoas, saldos, recibos, importações, histórico e todos os eventos anteriores; não usa exclusão de dados ou remoção de objetos. O snapshot protegido permanece legível para reconciliação. Também é possível voltar o frontend ao commit anteriormente servido.

Uma retomada exige conferir contagens/hashes/recibos, restaurar os grants exclusivamente de `public.hr_command_v1` e `private.hr_command` para `authenticated` pelo fluxo revisado e reabilitar o piloto. Não se reaplica a migração inicial para restaurar objetos existentes. As homologações preservadas são evidências, mas concessão oficial permanece desativada e só retorna pela configuração com RH/aprovador explícitos.
