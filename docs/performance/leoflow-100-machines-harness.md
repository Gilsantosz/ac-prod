# Ensaio de 100 sessões do LeoFlow

O harness `tests/load/leoflow-100-machines.mjs` mede ações HTTP em homologação e bloqueia os identificadores conhecidos de produção antes de autenticar. Não certifica a capacidade do LeoFlow sozinho. A rodada integrada precisa do banco/RLS/RPCs reais, Auth independente, Storage, produtores reais de arquivos e navegadores desktop e 390 px durante a mesma carga.

## Estado e limites verificados em 29/10/2026

- GitHub `Gilsantosz/ac-prod`, `main=f86e440dc1dd000c90e42613aed2b24c5123114a` no início do trabalho.
- O job de contrato do [run 40984438139](https://github.com/Gilsantosz/ac-prod/actions/runs/40984438139/job/123832025542) não iniciou: a annotation informa falha de pagamento/limite de gastos da conta. Qualidade e release de banco foram pulados. Não foi observado defeito de código nesse job e os gates não passaram.
- Workers Builds publicou por outro caminho: build `32ecc26c-aa82-43da-9241-6dd1bf3ae201`, versão `d0c09b17-abc7-4964-bd48-8c046788f835`. A configuração auditada era `npm run build` seguido de `npx wrangler deploy`, independente de Actions.
- O inventário Supabase retornou branch `capacity-test`, ref `smnsihksrhzbkhcbdjfu`, mas `get_project` retornou `Project not found`. Sua disponibilidade, infraestrutura e isolamento não estão comprovados; não foi tratada como homologação pronta.
- Há PostgreSQL 17.11 local. Banco local com sessões/triggers/RPCs reais valida concorrência de banco; não inclui gateway Supabase, Auth, Storage, Realtime, rede ou renderização. Testes com respostas simuladas validam o próprio harness, sem medir capacidade do produto.

Nenhuma instância ou plano pago é criado pelo harness. Um Supabase local descartável é uma alternativa sem nova contratação, mas exige runtime de containers funcionando, a stack local completa, schema equivalente e fixtures. Instalar SDK ou encontrar um binário Docker não comprova que esses serviços estejam ativos.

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

Crie todas as contas necessárias pelo fluxo seguro de seed da homologação. O harness não cria usuários, não muda permissões e não usa service role. Não coloque credenciais na linha de comando ou em repositório.

## Planos HTTP, revisão e arquivos

Cada ação possui `steps` de requisições reais. A leitura padrão do esqueleto chama `get_order_consultation_summary_v2(p_kind,p_target_id)`, captura `revision` e a envia para `list_order_consultation_pieces_v2(p_kind,p_target_id,p_revision,p_after,p_limit,p_filters)`. O retorno da página deve repetir a revisão. Confirme as assinaturas e os campos na migration efetivamente instalada antes do ensaio. Acrescente ações de faltantes, busca, filtros, histórico e detalhes nos recursos autorizados; uma ação pode gerar várias requisições, todas contadas. Uma página não fornece os totais do universo.

`{"$value":"revision"}` insere o valor capturado, preservando seu tipo. `{"$value":"resource.id"}` usa o recurso do ator. Caminhos precisam ser relativos à origem staging e não seguem redirects. Nenhuma resposta/resumo/CSV original é registrado no relatório.

Os produtores devem ligar o plano ao fluxo oficial existente, incluindo upload privado com caminho único, recibo durável, confirmação autorizada e consulta de estado terminal. Não substitua a conciliação por uma escrita direta em peças. Cada produtor recebe `requestKey` exclusivo por rodada/ator/iteração para usar na chave idempotente do contrato real. `receipt:true` marca a resposta do recibo. `poll` só aceita endpoint de leitura, condição terminal, intervalo e prazo; estados de falha/conflito precisam estar em `terminalFailures`.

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

Essa instrumentação e as 109/209 contas são dependências explícitas ainda necessárias quando não há homologação funcional. Sem elas, a verificação integrada é **não executada**.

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

Cada entrada da matriz executa um burst simultâneo de leitores, depois uma ação por leitor a cada cinco segundos, com chegada independente de respostas. Cem leitores oferecem 20 ações/s. O primeiro intervalo após o burst representa cinco segundos de pausa; a fase sustentada é escalonada a partir daí. Cada produtor oferece um arquivo por minuto por padrão (`producerPeriodMs` configurável); variar PCP/CSV e volumes é uma rodada distinta. Oito produtores não é limite do produto.

Use fixtures de 1.000/5.000/10.000/20.000 peças dentro dos limites reais; distribua recursos e volumes entre os atores. Para leitores no modo `popular`, cada ator usa seu primeiro recurso autorizado; em `distributed`, percorre os recursos de seu escopo. Cada chegada de produtor nominal exige sua própria fixture/versão preparada. Os produtores sempre percorrem a sequência de arquivos, mesmo quando leitores se concentram no lote popular. Repetir ciclicamente o mesmo arquivo e medir somente deduplicação não prova processamento sustentado; o harness rejeita falta de fixtures por padrão. `allowFixtureReuse:true` é reservado a cenários explícitos de duplicação e deve ser apresentado como tal. `rawFile` e `sha256` podem usar `{"$value":"resource.file"}` e `{"$value":"resource.sha256"}` para alternar bytes verificados por chegada. Os 150/200 procuram o limite seguinte, sem virar promessa de capacidade.

`unprimed` não esvazia caches do PostgreSQL/CDN. `client-warmed` faz uma ação por leitor antes de medir, com requisições de warm-up registradas separadamente. Para comparar banco frio/aquecido, restaure a mesma fixture em ambiente descartável e registre o procedimento e infraestrutura; não reinicie banco de produção para limpar cache.

## Métricas e interpretação

O relatório privado (`600`) inclui perfil, SHA de schema/manifest, identidades independentes em contagem, ações agendadas/iniciadas/concluídas/atrasadas/descartadas, timeouts, bytes de requisição/resposta, quantidade de requisições por ação, 429, códigos de falha, p95/p99 por ação e operação HTTP, recibos duráveis, bytes de upload, duração/throughput de jobs, fila ao longo do tempo, pico e tempo de drenagem, além das assertions independentes antes/depois.

A latência é contada da chegada programada até o término, incluindo atraso do gerador. Quando o gerador atinge seu limite de requisições ou se atrasa demais, marca a chegada como descartada; não aguarda respostas para reduzir a carga silenciosamente. Falhas e drops recebem valor não limitado nos percentis usados pelo SLO (`p95_unbounded`/`p99_unbounded`), exibido como `null` no número JSON; os percentis observados de todas as requisições iniciadas também ficam registrados, incluindo erros rápidos. Uma falha sempre reprova o perfil nominal, mesmo que represente menos de 1% da amostra.

`api_profile_passed` exige zero falhas/drops de leitores e produtores, p95 ≤ 2 s e p99 ≤ 5 s dos leitores, fila final vazia e integridade válida. `minimum_profile_exercised` só fica verdadeiro a partir de 100 leitores, 30 minutos e 4+4 produtores. O campo `capacity_certification` sempre permanece `NOT_CERTIFIED_BY_API_HARNESS`: navegação p95 ≤ 200 ms, tarefas longas, memória, fluxo desktop/mobile, câmera/galeria quando aplicável e propagação p95 ≤ 5 s ainda precisam de prova de navegador durante a mesma rodada.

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
