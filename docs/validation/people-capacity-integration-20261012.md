# Pessoas, férias e capacidade no LeoFlow

## Comportamento entregue

O módulo usa identidades de RH próprias, com UUID imutável, referência opcional ao operador/usuário existente e identificador corporativo separado da credencial de coleta. As cinco páginas nativas compartilham o setor ativo, os filtros e uma consulta protegida do Supabase. Referências de empregador, calendários, competências e habilitações ficam na área de pessoas e na aba de Configurações.

A capacidade prevista resulta da interseção entre jornadas individuais, pausas, férias em dias civis, ausências e afastamentos. Sobreposições não duplicam horas. Escalas, habilitações e modelos incompletos deixam a previsão indisponível; uma falha das metas não transforma a meta em zero nem apaga horas conhecidas. Metas vigentes usam o motor canônico de vigência e calendário do produto. Unidades e células seriais permanecem separadas, sem total físico artificial. Metas, OEE e produção confirmada preservam sua metodologia.

Caso sintético de aceite: dez pessoas, 80 horas de escala, 16 horas de férias e quatro horas de falta parcial resultam em 60 horas disponíveis. Com taxa de 10 peças por hora de trabalho, a base é 800 peças, a previsão 600 e a meta vigente 750: risco estimado de 150 peças. A capacidade nominal de referência continua separada. O absenteísmo nesse exemplo é 4/64 = 6,25%, sem contar férias como falta.

O PCP compara a carga com a previsão compartilhada pela célula ou com o modelo do recurso identificado. A redistribuição conserva pedido, operação, unidade, origem e volume e usa apenas datas posteriores com capacidade conhecida. Pendências impedem aplicação parcial silenciosa. Rascunhos podem receber a proposta; revisões publicadas originam uma nova revisão em rascunho e continuam vigentes até a publicação separada. Cenários de férias e jornadas adicionais alteram apenas uma cópia da projeção, registram hipóteses e versões e são invalidados quando as entradas mudam.

## Segurança e decisões de RH

Ser administrador técnico não atribui as finalidades `manage_hr_records` ou `approve_vacations`. Consultas operacionais recebem a projeção mínima de disponibilidade, sem dados de contrato, saldo, motivo restrito, documento médico ou credencial. A exportação usa campos operacionais permitidos e confere setor, conta, geração e período antes de gerar o artefato. Não há divulgação de dados médicos por relatórios, Telegram ou IA.

As aprovações oficiais exigem permissão específica, regras e instrumento coletivo homologados, calendário aplicável e saldos reconciliados. O perfil geral individual CLT confere janela concessiva, parcelamento, consentimento, aviso, abono, repousos, conflitos e cobertura configurada. Regimes especiais ou informação desconhecida não ganham aprovação presumida. A prévia explica impedimentos e sugestões preenchem apenas um rascunho. A validação definitiva e a reserva ocorrem no servidor.

O livro de dias registra crédito, ajuste, reserva, consumo, liberação e abono. Cancelamentos preservam dias gozados e abono pago. Comandos usam versões esperadas, recibos idempotentes, locks por pessoa entre setores e por workspace, histórico e outbox privados. Os testes de concorrência utilizam sessões independentes do PostgreSQL 17, com banco vazio e isolado.

## Base atual e migração assistida

Foi capturada uma prévia privada das tabelas visíveis da aplicação LSM-Férias, versão compartilhada 6/site 38. Essa captura não representa uma cópia integral do arquivo Excel. A origem mostra 43 colaboradores, 207 períodos aquisitivos, 48 planejamentos e 16 registros nas consultas de aprovadas e histórico. Estas duas consultas podem repetir o mesmo fato; datas sugeridas do planejamento não são aprovações.

O usuário confirmou Leomadeiras como empregador, todos os colaboradores no setor LSM e a matrícula da fonte como identificador de RH. ADM e Almoxarifado ficam como cadastro de RH sem célula produtiva. A preparação contém 43 identidades, 43 vínculos e 207 períodos, com origem preservada e validação pendente. Fatos históricos e planejamentos ficam separados para conferir a convenção das datas e conciliar os saldos. Nenhum vínculo com operador é inferido pelo nome.

A importação exige SHA-256 da fonte, mapeamento e conferência das linhas. Retorna resultado individual, incluindo pendências e rejeições, sem declarar sucesso integral quando há erro. Repetir a mesma fonte e seleção não duplica registros. Macros não são executadas e valores de fórmulas exigem conferência. Dados privados e a prévia real permanecem fora do Git.

## Medição sintética do cálculo e validade da prévia PCP

A medição local de `buildPeopleCapacitySnapshot` utilizou Node.js 24.13.1, 43 identidades artificiais, jornadas de oito horas e modelos lineares explícitos. Não houve dados pessoais reais, chamadas remotas, férias ou ausências nesse conjunto. O cronômetro cobre o cálculo síncrono em memória; não mede banco, rede, renderização do navegador ou concorrência de usuários.

| Recorte sintético | Jornadas recebidas | Linhas de projeção | Antes dos índices | Depois dos índices |
| --- | ---: | ---: | ---: | ---: |
| 30 dias, uma célula e um turno | 1.290 | 30 | 189,00 ms | 188,26 ms |
| 365 dias, uma célula e um turno, primeira execução | 15.695 | 365 | 3.859,80 ms | 2.143,40 ms |
| 365 dias, uma célula e um turno, segunda execução | 15.695 | 365 | 3.303,45 ms | 2.494,01 ms |
| 365 dias, nove células e três turnos | 15.695 | 9.855 | 14.722,61 ms | 3.948,83 ms |

Todas as execuções anuais preservaram 125.560 horas programadas e disponíveis e a quantidade integral de jornadas e linhas esperadas. O adaptador passou a indexar pessoa, contexto, modelo, célula e alocação; uma seleção completa reutiliza sua projeção global exata. Seleções parciais continuam calculando sua própria união de intervalos e mantendo os conflitos globais. A otimização não trunca dados, soma produção serial nem altera as regras jurídicas. Os 103 testes de domínio, adaptador, cenários e motor PCP passaram após a mudança.

O caso anual amplo teve redução de aproximadamente 73% nesta execução. O cálculo anual ainda custa cerca de dois a quatro segundos neste ambiente. Esses poucos ensaios sintéticos não estabelecem SLO, capacidade de produção, latência de usuários ou garantia para outros dispositivos. As evidências antes/depois e o roteiro reproduzível ficam nos arquivos privados `outputs/people-capacity-synthetic-benchmark-baseline-20261012.json`, `outputs/people-capacity-synthetic-benchmark-20261012.json` e `outputs/people-capacity-synthetic-benchmark.test.js`, fora do Git.

A prévia do PCP é invalidada por revisão, timestamp da consulta, horizonte, setor, geração, conta, permissões ou tarefas diferentes. Erro na consulta, mesmo com dados em cache, ou cobertura de um período anterior impedem aplicação; erro de avaliação mantém a página utilizável. O diálogo só fecha depois de `onApply` confirmar sucesso. Falha de gravação preserva proposta e mensagem para conferência, sem alegar aplicação concluída.

## Validação e implantação

As provas do domínio, adaptador, exportação, comandos, importação, páginas, configuração e PCP usam dados sintéticos. A suíte de navegador intercepta integralmente o tráfego Supabase e verifica as cinco rotas, filtros, ano completo, troca LSM/CS, falhas de consulta/gravação, finalidade de RH e conservação da previsão quando as metas falham. Imagens de desktop e celular são sintéticas.

A implantação exige revisão da migração aditiva, testes de API e concorrência no PostgreSQL, lint, tipos, testes de regressão, auditoria de dependências/segredos, build e os gates atuais do workflow de publicação. É necessário comprovar o commit efetivamente servido; merge ou build local não comprovam publicação.

O rollback lógico está em `supabase/rollbacks/20261012043208_people_capacity_pilot.sql`: pausa o módulo e as aprovações e revoga escrita, preservando identidades, saldos, histórico, recibos, importações e outbox para reconciliação. Não se apagam dados para retornar a versão do front-end.

As permissões reais de RH, a gravação da base após a conferência e a homologação jurídica/operacional são etapas explícitas. A implantação inicial mantém as aprovações oficiais desabilitadas e não concede automaticamente nova finalidade a usuários existentes.

## Evidência de fechamento em 12/10/2026

A suíte completa passou em uma execução com dois workers: 231 arquivos e 1.540 testes. Lint, typecheck, contrato estático de rollout, sintaxe dos quatro módulos Edge e varredura de segredos passaram. A auditoria de dependências de produção informou zero vulnerabilidades. A rodada final de navegador passou 8/8 com URL e chave fictícias; a suíte permite somente nesse contexto o endpoint fictício antes bloqueado pela CSP, mantendo HTTP e WebSocket interceptados e a política publicada intacta.

PGlite e PostgreSQL 17.11 isolado passaram os mesmos 133 checks. Duas sessões reais passaram 36 assertions de concorrência, incluindo disputa por saldo/cobertura, dupla jornada, importação contra edição e revogação de autorização durante espera. A revisão independente não encontrou impedimentos remanescentes no diff final. A forma do lote preparado foi anonimizada em memória e aceita em 293/293 linhas, com replay por request e por arquivo; contratos e períodos continuam pendentes de validação, sem homologação de dados reais.

A migração foi aplicada ao projeto confirmado e seu conteúdo armazenado no histórico conferiu o SHA-256 `853d916a67cb30fbb6d58d4efa610b1ea1e19da1e559c0a9fea6959617c6e0ee`. O timestamp gerado pelo MCP foi conciliado exclusivamente para essa entrada, condicionado ao hash integral, com a versão do arquivo `20261012043208`. Foram verificados 19 objetos públicos e quatro privados com RLS e zero grants diretos a `anon`, `authenticated` ou `PUBLIC`. O marcador público `get_people_capacity_release_state()` retornou `schema_ready=true`. Os oito gates atuais do workflow passaram pela API pública.

O piloto fica habilitado em LSM e pausado em CS, conforme o mapeamento escolhido. Há zero pessoas e vínculos reais no módulo e nenhuma aprovação oficial habilitada. O perfil técnico de verificação recebe somente a projeção operacional e não possui os propósitos de RH ou aprovação. A comparação dos advisors antes/depois conservou os mesmos ERROR/WARN preexistentes; os 23 INFO adicionais representam RLS sem política nos objetos fechados à leitura direta, protegidos pelas APIs específicas.

A comprovação do commit servido e do build de produção deve ser registrada no artefato de implantação depois do merge. Este registro de testes e schema, por si só, não comprova disponibilidade das telas publicadas.
