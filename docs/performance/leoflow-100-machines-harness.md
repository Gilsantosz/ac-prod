# Ensaio de 100 sessões do LeoFlow

O harness `tests/load/leoflow-100-machines.mjs` mede ações HTTP em homologação e bloqueia os identificadores conhecidos de produção antes de autenticar. Não certifica a capacidade do LeoFlow sozinho. A rodada integrada precisa do banco/RLS/RPCs reais, Auth independente, Storage, produtores reais de arquivos e navegadores desktop e 390 px durante a mesma carga.

## Estado e limites verificados em 30/10/2026

- GitHub `Gilsantosz/ac-prod`, `main=f86e440dc1dd000c90e42613aed2b24c5123114a` no início do trabalho.
- Implementação inicial no SHA `5a900369848642d4613e85975b2d11d70df53e3e`, [PR draft 292](https://github.com/Gilsantosz/ac-prod/pull/292). Correções posteriores de principal do worker, polling e avaliação dos SLOs precisam de novo commit e nova vinculação do observador; o SHA inicial não representa essas correções posteriores.
- O job de contrato do [run 40984438139](https://github.com/Gilsantosz/ac-prod/actions/runs/40984438139/job/123832025542) não iniciou: a annotation informa falha de pagamento/limite de gastos da conta. Qualidade e release de banco foram pulados. Não foi observado defeito de código nesse job e os gates não passaram.
- Workers Builds publicou por outro caminho: build `32ecc26c-aa82-43da-9241-6dd1bf3ae201`, versão `d0c09b17-abc7-4964-bd48-8c046788f835`. A configuração auditada era `npm run build` seguido de `npx wrangler deploy`, independente de Actions.
- O branch existente `capacity-test`, ref `smnsihksrhzbkhcbdjfu`, foi confirmado pelo inventário, SQL e Auth reais. `get_project` continua retornando 404 para esse ref de branch; isso é uma limitação dessa operação de gerenciamento, não ausência do banco. Não foi contratado serviço novo. O trabalho remoto desta rodada está restrito a esse branch.
- Há 209 identidades sintéticas independentes verificadas em `/token` e `/user`: 200 leitores, quatro PCP, quatro CSV e observador. Dois canários separados passaram antes da expansão. Foram criados dois setores e oito células sintéticos; as contas são `operator`, sem administradores. Leitores não têm permissões de importação. Os cinco tipos de escopo passaram por API real: acesso próprio e negativa de outro setor. Uma falha transitória de listagem de setores foi preservada na evidência inicial e a repetição isolada passou.
- Dois arquivos PCP reais de 1.000 peças foram enviados pelo pipeline canônico, preservando o original no Storage, hash, 20 partes e readback: batches `d457d08f-52a1-4685-98c4-2dd293981fb2` (A) e `f8bd774a-c920-45f4-b4d4-4cfaaa590cbc` (B). O preparo levou 52,7 s e 45,7 s; esses tempos são de setup, não throughput do executor durável. Nenhuma produção, leitura de operador ou conclusão foi fabricada. Os volumes 5k/10k/20k têm gerador e oráculo de origem, mas ainda não foram importados para uma rodada nominal completa.
- A primeira consulta Auth real de um leitor por vez, com 1.000 peças por setor, falhou no SLO: summary de 4,16–5,06 s e página de 100 peças de 6,24–6,67 s. A negativa cruzada retornou HTTP 200 com `found:false`, conforme o contrato. Evidência imutável: `capacity-test/first-read-probe.json`.
- O diagnóstico posterior, somente leitura, de 1 e 10 leitores por 60 s ficou reprovado e não foi ampliado. Um leitor: 12 ações, seis sucessos e seis timeouts de 8 s; dez leitores: 120 ações, 120 timeouts no summary, sem drops nem 429. O prazo de 8 s cobre toda a ação; uma página pode não chegar a iniciar. A rodada de um leitor atravessou a aplicação de uma migration, e outras investigações de SQL/navegador podem ter concorrido. Essas rodadas não isolam causa nem certificam capacidade. As evidências registram horários, hashes do harness e delta de schema.
- O Realtime real respondeu `transport:postgres_changes`, o canal autenticado chegou a `SUBSCRIBED` e as seis tabelas de consulta foram encontradas na publicação. Isso comprova configuração e conexão, sem prova de propagação. A consulta visível agora deve consultar apenas a revisão leve a cada 4,0–4,2 s, além das invalidações de eventos. O SLO de progresso renderizado ainda exige correlação durante a mesma carga.
- O novo [run do PR 292](https://github.com/Gilsantosz/ac-prod/actions/runs/40998645437/job/123877613596) também falhou antes do runner por pagamento/limite de gastos: zero steps, qualidade/banco/build pulados. A evidência `github-pr292-actions.json` preserva esse resultado sem tratá-lo como falha de teste de código.
- Há PostgreSQL 17.11 local. Banco local com sessões/triggers/RPCs reais valida concorrência de banco; não inclui gateway Supabase, Auth, Storage, Realtime, rede ou renderização. Testes com respostas simuladas validam o próprio harness, sem medir capacidade do produto.

Nenhuma instância ou plano pago é criado pelo harness. A capacidade de 100 máquinas continua **não certificada**. Os bloqueios observados em leitura precisam ser corrigidos e medidos antes da matriz 25/50/100; PCP/CSV nominais também dependem da validação real do consumidor durável e do SHA final. Os ensaios de falha usam corpus reservado e não substituem a rodada nominal.

## Contrato e autenticação

Requisitos de execução:

1. Node.js 22 ou superior, sem pacote novo. `node --test tests/load/leoflow-*.test.mjs` valida segurança, agendamento aberto, métricas, gates e conformidade do adaptador.
2. Origem Supabase de homologação identificada: `https://<ref>.supabase.co`. Localhost só é aceito com classificação `disposable`. O ref de produção `uozuzdfvnufsjsonswag`, `leoflow.net` e o frontend `ac-prod2` são recusados.
3. Manifest de fixtures sintéticas com SHA do schema instalado, setor, recursos e arquivo privado de contas. Produção clonada com dados pessoais não é fixture sintética.
4. Uma conta Auth real por leitor, produtor e observador, com permissões e setores representativos. Cem leitores + quatro produtores PCP + quatro CSV + observador requerem **109 contas independentes**. Para a matriz até 200, são 209 contas. O executor faz login de cada conta, consulta `/auth/v1/user` e exige `sub` e `session_id` distintos; uma sessão compartilhada não satisfaz a pré-condição.
5. Publishable key de homologação em `LEOFLOW_LOAD_PUBLISHABLE_KEY`. Secret keys e JWT `service_role` são recusados. Senhas ficam somente em arquivo local com modo `600`; não entram no manifest público, relatório ou terminal.
6. Login/refresh são separados da carga operacional. O refresh mantém a identidade e o session ID e não cria sessão privilegiada para servir os 100 leitores.

Gere o esqueleto sem sobrescrever arquivo existente:

```sh
node tests/load/leoflow-fixture-template.mjs /private/tmp/leoflow-fixture.json
```

O esqueleto vem com `bindingRequired:true` e não executa. Preencha setores e IDs sintéticos reais, SHA instalado e contratos de produtores/observadores; só então remova essa trava. O arquivo `accounts.private.json`, no mesmo diretório do manifest, tem este formato (valores abaixo são ilustrativos):

```json
{
  "reader-001": {"email":"reader001@example.invalid","password":"local-secret"},
  "canonical-observer": {"email":"observer@example.invalid","password":"local-secret"}
}
```

O executor de carga não cria usuários, não muda permissões e não usa service role. O preparador separado `leoflow-capacity-auth-fixture.mjs` tem alvo fixo de homologação, guard de nonce e SQL aditivo para novas contas sintéticas. Nesta rodada, sem credencial Admin API disponível, o seed Auth de homologação foi autorizado após inspeção do schema/trigger; usou bcrypt local e nunca incluiu senha em plaintext no SQL. As duas contas canário foram validadas no Auth HTTP real antes de criar as demais. Não se trata de uma migration de Auth de produção. Não coloque credenciais na linha de comando ou em repositório.

## Planos HTTP, revisão e arquivos

Cada ação possui `steps` de requisições reais. A abertura do esqueleto usa uma única chamada a `get_order_consultation_initial_v2(p_kind,p_target_id,p_limit=50,p_missing_limit=3)`, com summary e `initial_page` na mesma revisão. `initial_missing` indica a página inicial da fonte oficial quando ela existe, inclusive zero faltantes. O executor guarda a revisão em cache privado por sessão/ator/setor/recurso e as ações sustentadas medem summary, primeira página e faltantes separadamente, sem repetir summary antes de cada página. O retorno da página deve repetir a revisão. Perfis de 100+ exigem esse caminho de abertura real.

Uma mudança detectada pelo polling leve recarrega o DTO inicial completo, sem atribuir um token novo a totais/páginas antigos. Um erro de leitura `40001/CONSULTATION_REVISION_CHANGED` permite um único resnapshot e repetição controlada daquela ação. O prazo e a latência continuam contados da chegada original; contadores de transientes/resnapshots/retries e resumos de tentativas HTTP com falha permanecem no relatório. Outro conflito falha explicitamente. Não há retry de mutação ou ACK incerto.

Confirme as assinaturas e os campos na migration efetivamente instalada antes do ensaio. Acrescente ações de busca, filtros, histórico e detalhes nos recursos autorizados; uma ação pode gerar várias requisições, todas contadas. Uma página não fornece os totais do universo. O perfil atual também não substitui esses cenários adicionais.

`{"$value":"revision"}` insere o valor capturado, preservando seu tipo. `{"$value":"resource.id"}` usa o recurso do ator. Caminhos precisam ser relativos à origem staging e não seguem redirects. Nenhuma resposta/resumo/CSV original é registrado no relatório.

Os produtores devem ligar o plano ao fluxo oficial existente, incluindo upload privado com caminho único, recibo durável, confirmação autorizada e consulta de estado terminal. Não substitua a conciliação por uma escrita direta em peças. Cada produtor recebe `requestKey` exclusivo por rodada/ator/iteração para usar na chave idempotente do contrato real. `receipt:true` marca a resposta do recibo. `poll` só aceita endpoint de leitura, condição terminal, intervalo e prazo; estados de falha/conflito precisam estar em `terminalFailures`.

O preparador operacional pareia PCP e CSV no mesmo batch, sem pré-importar outra composição para o CSV. O canário explícito de até 60 s/1k pré-arquiva e verifica o original no Storage durante o preparo porque `create_pcp_import_batch` exige objeto pertencente ao ator. Ele então cria metadados e job em recebimento; partes originais/normalizadas, aceitação, consumidor, CSV e imagens acontecem na rodada. O relatório declara que esse canário exclui o upload inicial do original. O adaptador nominal separado prepara somente arquivos locais e executa upload/criação/begin na chegada medida; registra a expectativa com o observador independente antes da aceitação e entrega o recibo ao CSV por arrivalKey. Ele passou em testes locais de contrato; isso não constitui execução nominal remota. Quotas, comandos, guarda do trigger de rotas, diário e cleanup estão em [leoflow-capacity-run-preparation.md](leoflow-capacity-run-preparation.md).

Etapas com `rawFile` exigem `sha256` e fazem upload dos bytes exatos. CSV permanece limitado a 2 MiB; outros arquivos são limitados ao menor entre `maxBytes` e 12 MiB. Esses limites de transferência do harness não substituem os limites/regras do parser oficial. Use o pipeline real para preparar PCP/CSV/imagens e respeite a faixa atual de até 20 mil linhas/peças. Registre linhas de origem, quantidade declarada, peças físicas, decisões e imagens como grandezas distintas na fixture.

Não há retry automático de mutações ou de ACK perdido. Uma falha fica explícita no resultado. A prova de recuperação deve ter plano específico que consulte recibo/checkpoint do mesmo job antes de qualquer reenvio. O harness não reinicia processos externos, expira leases nem revoga permissões sozinho; esses cenários dependem do controlador da homologação e dos testes de integridade correspondentes.

## Observação independente obrigatória

O executor não inicia carga sem marcador, fila e baseline canônica autenticados pelo observador. O esqueleto nomeia os contratos **exclusivos das fixtures de homologação** abaixo. Eles não são migrations de produção nem se presume que existam no LeoFlow:

| Contrato de fixture | Resultado exigido |
| --- | --- |
| `get_leoflow_load_environment_v1(p_fixture_id)` | `environment`, `project_ref`, `fixture_id`, `schema_sha` exatamente iguais ao alvo instalado |
| `get_leoflow_load_queue_v1(p_fixture_id)` | Contagens canônicas do escopo sintético: `queued`, `processing`, `oldest_age_ms` |
| `get_leoflow_load_integrity_v1(p_fixture_id)` | Totais independentes de peças/faltantes/baixas/reposições/auditoria, duplicações, visibilidade fora do setor, jobs inacabados e registros de produção/leituras de operador |

Podem ser adaptados para endpoints de observação já existentes: altere paths, captures e assertions do manifest, preservando a validação do marcador. As funções de observação precisam calcular a verdade do banco, com as regras reais e acesso restrito ao observador de homologação; não repetir contadores retornados pelo job para provar sua própria integridade. Compare deltas esperados de cada fixture e também os recursos fora do escopo. A configuração do esqueleto preserva produção e leituras de operador e exige zero duplicações/vazamento/jobs presos, mas deve ser completada com os totais esperados dos arquivos semânticos e dos grupos equivalentes.

Nesta homologação, a instrumentação e as 209 contas existem. Os arquivos privados ficam em `/private/tmp/leoflow-capacity-fixture-20261030`, modo 600; o repo contém somente evidências sanitizadas. A versão do observador instalada inicialmente está vinculada ao SHA `5a9003…`. Após o próximo commit de correções, gere e instale novamente o SQL de observação com `--mode observer --schema-sha <SHA_COMPLETO>` e registre os hashes SQL vivos; um manifest apontando para outro SHA falha antes de iniciar.

O namespace nominal é `cap100-20261030-run1/`, excluindo explicitamente o subprefixo reservado `cap100-20261030-run1/fault-`. Os jobs de falha desse subprefixo são contados separadamente em `excluded_fault_jobs`, preservando seus recibos e histórico. Nenhuma falha sob o prefixo nominal é excluída. Essa separação precisa estar instalada no helper do observador antes da rodada nominal; as evidências de diagnóstico preservam também a rejeição de integridade do helper anterior, que incluía o corpus de falhas.

## Perfis reproduzíveis

Configure a confirmação exata em ambiente seguro, sem colar senhas ou tokens no chat:

```sh
export LEOFLOW_LOAD_CONFIRM='staging:REF_DE_HOMOLOGACAO'
node tests/load/leoflow-100-machines.mjs --manifest /private/tmp/leoflow-fixture.json --output /private/tmp/leoflow-30m.json --sessions 100 --duration-seconds 1800 --pcp 4 --csv 4 --resources distributed --cache unprimed
node tests/load/leoflow-100-machines.mjs --manifest /private/tmp/leoflow-fixture.json --output /private/tmp/leoflow-60m.json --sessions 100 --duration-seconds 3600 --pcp 4 --csv 4 --resources popular --cache client-warmed
```

Matriz progressiva, com duração parametrizada e oito produtores como referência inicial:

```sh
node tests/load/leoflow-100-machines.mjs --manifest /private/tmp/leoflow-fixture.json --output /private/tmp/leoflow-matrix.json --matrix 1,10,25,50,100,150,200 --duration-seconds 1800 --pcp 4 --csv 4
```

Cada entrada da matriz executa um burst simultâneo de leitores, depois uma ação por leitor a cada cinco segundos, com chegada independente de respostas. Cem leitores oferecem 20 ações/s. Além dessas ações, `revisionPolling` oferece a RPC leve `get_order_consultation_revision_v2` em intervalos de 4.000 ms com jitter de até 200 ms por ator, aproximadamente mais 24,4 requisições/s para 100 consultas visíveis. O relatório separa `by_kind.revision` e `revision_polling`; esse tráfego não é contado como ação humana nem dilui os percentis de summary/página/faltantes. Perfis de 100 ou mais são bloqueados sem essa configuração. A UI pausa o polling em background e remove o timer ao desmontar; o gerador representa consultas visíveis durante toda a rodada.

O primeiro intervalo após o burst representa cinco segundos de pausa; a fase sustentada é escalonada a partir daí. O perfil nominal confirmado pelo usuário exige um arquivo NOVO a cada dez minutos por usuário: quatro PCP e quatro CSV, `producerPeriodMs=600000` (`--producer-period-seconds 600` no preparador). Isso oferece 12 PCP + 12 CSV em 30 minutos e 24 + 24 em 60 minutos. Os 100 leitores continuam oferecendo 20 ações/s, além de aproximadamente 24,4 polls leves/s após a consulta ficar ativa. A taxa anterior de um arquivo/minuto é um planejamento de estresse histórico; os registros já executados permanecem inalterados. Variar taxa, PCP/CSV e volumes é uma rodada distinta. Oito produtores não é limite do produto.

Use fixtures de 1.000/5.000/10.000/20.000 peças dentro dos limites reais; distribua recursos e volumes entre os atores. Para leitores no modo `popular`, cada ator usa seu primeiro recurso autorizado; em `distributed`, percorre os recursos de seu escopo. Cada chegada de produtor nominal exige sua própria fixture/versão preparada. Os produtores sempre percorrem a sequência de arquivos, mesmo quando leitores se concentram no lote popular. Repetir ciclicamente o mesmo arquivo e medir somente deduplicação não prova processamento sustentado; o harness rejeita falta de fixtures por padrão. `allowFixtureReuse:true` é reservado a cenários explícitos de duplicação e deve ser apresentado como tal. `rawFile` e `sha256` podem usar `{"$value":"resource.file"}` e `{"$value":"resource.sha256"}` para alternar bytes verificados por chegada. Os 150/200 procuram o limite seguinte, sem virar promessa de capacidade.

O manifest declara `sourceFileSha256` em cada recurso de produtor. PCPs nominais precisam de hashes originais distintos; CSVs precisam de pares batch/hash distintos. Isso permite declarações oficiais de zero faltantes com os mesmos cabeçalhos em batches diferentes, enquanto rejeita copiar o mesmo recurso para fingir novas chegadas. O hash declarado também precisa coincidir com o contexto imutável carregado. O preparador usa os dois batches A/B existentes para abertura válida da consulta; essa rodada representa concentração em lote popular por setor. Ela não comprova um cenário de 100 lotes distintos.

`unprimed` não esvazia caches do PostgreSQL/CDN. `client-warmed` faz uma ação por leitor antes de medir, com requisições de warm-up registradas separadamente. Para comparar banco frio/aquecido, restaure a mesma fixture em ambiente descartável e registre o procedimento e infraestrutura; não reinicie banco de produção para limpar cache.

## Métricas e interpretação

O relatório privado (`600`) inclui perfil, SHA de schema/manifest, identidades independentes em contagem, ações agendadas/iniciadas/concluídas/atrasadas/descartadas, timeouts, bytes de requisição/resposta, quantidade de requisições por ação, 429, códigos de falha, p95/p99 por ação e operação HTTP, recibos duráveis, bytes de upload, duração/throughput de jobs, fila ao longo do tempo, pico e tempo de drenagem, além das assertions independentes antes/depois.

`durable_receipt_phases` avalia preparação e aplicação separadamente; o recibo compatível da ação registra o pior. `checkpoint_observations` preserva IDs sintéticos, estados, contadores e timestamps da API para correlacionar com o browser. Os PNGs novos têm 4.050 e 773.603 bytes; a análise B1 usa o algoritmo real no preparo local. O plano verifica bytes no Storage, associação normalizada, path/owner e B1 pelo RPC oficial, mas não mede decode/worker do browser durante a carga.

A fila exclusiva da fixture retorna `server_now`, usado para calibrar o offset pelo intervalo completo de RTT. `api_checkpoint_visibility` compara a primeira observação de mudanças reais com `updated_at`/`completed_at`, conservando limite inferior/superior e incerteza. Repetições sem progresso e espera inicial ficam fora dos percentis. Cada classe de job e fase de progresso/conclusão precisa ter p95 superior ≤ 5 s; conclusão esperada ausente ou relógio sem calibração reprova o perfil. Essa métrica mede observação por API e não certifica a renderização em outro cliente.

A latência é contada da chegada programada até o término, incluindo atraso do gerador. Quando o gerador atinge seu limite de requisições ou se atrasa demais, marca a chegada como descartada; não aguarda respostas para reduzir a carga silenciosamente. Falhas terminais e drops recebem valor não limitado nos percentis usados pelo SLO (`p95_unbounded`/`p99_unbounded`), exibido como `null` no número JSON; os percentis observados de todas as requisições iniciadas também ficam registrados, incluindo erros rápidos. Uma falha terminal sempre reprova o perfil nominal, mesmo que represente menos de 1% da amostra. Uma leitura recuperada por revisão só pode passar se terminar coerente dentro do SLO original; a falha HTTP intermediária continua visível em `raw_required_read_attempts`/`by_http_operation` e `read_recovery`.

`api_profile_passed` exige zero falhas/drops de leitores e produtores, p95 ≤ 2 s e p99 ≤ 5 s em **cada ação obrigatória** e separadamente nas operações HTTP summary, primeira página e faltantes, fila final vazia e integridade válida. Uma grande quantidade de faltantes rápidos não oculta summaries lentos. O polling separado precisa ocorrer sem erro/drop, e seu intervalo máximo mais o p95 da requisição precisa caber em 5 s para o orçamento de detecção da revisão. Isso ainda não mede o tempo até o progresso renderizado. `minimum_profile_exercised` só fica verdadeiro a partir de 100 leitores, 30 minutos e 4+4 produtores. O campo `capacity_certification` sempre permanece `NOT_CERTIFIED_BY_API_HARNESS`: navegação p95 ≤ 200 ms, tarefas longas, memória, fluxo desktop/mobile, câmera/galeria quando aplicável e propagação p95 ≤ 5 s ainda precisam de prova de navegador durante a mesma rodada.

Preserve a evidência da fila: backlog temporário não equivale a crescimento sustentável. Compare inclinação no trecho sustentado e drenagem ao encerrar chegadas. O harness mede a série e reprova fila que não drena no prazo; a análise de estabilidade e o dimensionamento precisam do mesmo volume/infraestrutura e das métricas de CPU/I/O/pool/locks disponíveis. Não inferir saturação de CPU só pela latência.

## Gates iguais antes de publicar

`scripts/assert-leoflow-release-gates.mjs` exige o SHA completo do checkout limpo, origin `Gilsantosz/ac-prod`, branch de produção e o mesmo SHA como HEAD atual de `main`. Pela API GitHub, exige contrato, qualidade e comprovação de banco no run de release mais recente, além de Security Checks, isolamento de setores, regressão de qualidade/reposição e Telegram. Outros workflows diretos que efetivamente rodaram no SHA também precisam passar. Um run anterior verde, resultado de PR, `skipped`, erro de rede, credencial ausente, billing ou falha/cancelamento não aprova release. As verificações pós-publicação por `workflow_run` ficam fora desse gate para evitar dependência circular.

O `deploy.yml` chama esse gate antes de gerar o artefato final, depois dos gates locais/banco. Em Workers Builds, configurar **Deploy command** para:

```sh
node scripts/deploy-leoflow-gated.mjs
```

O wrapper verifica `dist/build-info.json`, consulta novamente os gates do SHA e só então chama o Wrangler fixado no lockfile. Requer credencial GitHub com leitura de Actions/repositório privado no **secret store de build**, com nome `GITHUB_TOKEN` ou `GH_TOKEN`. Nunca use prefixo `VITE_`, conteúdo de frontend ou token em chat. A ausência dessa credencial bloqueia, sem publicação. `LEOFLOW_RELEASE_GATE_WAIT_MS` pode aguardar até uma hora; o padrão não espera e falha fechado. O fluxo não contrata planos nem altera billing.

**Configuração remota aplicada nesta tarefa:** o trigger `6f393a53-9081-45ea-ade1-2b225f18c8ea` passou de `npx wrangler deploy` para `node scripts/deploy-leoflow-gated.mjs`, com PATCH HTTP 200 e leitura posterior, `modified_on=2026-10-30T02:52:57.876Z`. Build command e branch main foram preservados. A versão ativa continuou `d0c09b17-abc7-4964-bd48-8c046788f835` com 100% de tráfego; isso não foi um deploy novo. Evidência: `evidence-20261029-100-machines/cloudflare-release-gate.json`.

O wrapper ainda precisa estar integrado em main e o secret GitHub de build ainda falta. Até isso e os gates estarem aprovados, novos builds falham fechados; a execução remota bem-sucedida do wrapper ainda não foi testada. A [documentação de Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) confirma `WORKERS_CI_COMMIT_SHA`/`WORKERS_CI_BRANCH` e que a configuração de Custom Builds no Wrangler não é honrada por Workers Builds. Por isso, só adicionar `[build]` ao Wrangler não fecha esse caminho.

Rollback específico da configuração: no mesmo trigger, restaurar **somente** `deploy_command` ao valor anterior `npx wrangler deploy`; preservar branch, build command, variáveis e demais configurações. Essa reversão reabre o caminho anterior independente dos gates e requer uma decisão explícita de operação. Não desfaz a versão ativa nem efeitos de banco. Desativar um novo executor também não desfaz baixas já confirmadas.

Depois da publicação permitida: verificar SHA integrado no GitHub, check Cloudflare concluído, versão ativa e porcentagem de tráfego, `/build-info.json` servido e hashes/definições/migrations Supabase reais. Nenhuma dessas etapas é substituída por HTTP 200 isolado ou por testes locais.
