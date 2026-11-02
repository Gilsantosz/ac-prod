# LeoFlow — checkpoint atual do bloco 1 de referências

O usuário solicitou uma revisão focal das cinco imagens mais recentes, após identificar diferenças na publicação anterior. Este é o escopo atual autorizado; os planos de capacidade no histórico abaixo continuam suspensos.

- Repositório: https://github.com/Gilsantosz/ac-prod.git
- Branch: codex/leoflow-reference-block1-20261102
- Base publicada confirmada antes desta revisão: 50d48531877a8258e36d12fe015f5cc2eb7c620b
- Checkout isolado: /private/tmp/leoflow-reference-block1-20261102
- Produção: https://leoflow.net; Supabase uozuzdfvnufsjsonswag; capacity-test smnsihksrhzbkhcbdjfu.
- Cloudflare: conta ba7c0b12a6721edd8f4395e4b49da264; Worker ac-prod2; trigger MAIN 6f393a53-9081-45ea-ade1-2b225f18c8ea.

A revisão abrange Consulta de Lotes e Pedidos, Painéis de Produtividade e modal de layout, Histórico do Kanban, Modo TV e Dashboard/central de Alertas MES. Os lotes em andamento permanecem na consulta em cards compactos, com identificação atual. Os detalhes e os fluxos de mutação existentes foram preservados; os recibos de cada área estão em docs/design-block1/.

Regra reiterada pelo usuário: seguir cada imagem página por página, sem alterações autorais na proposta; aplicar mudanças conforme as informações que ele fornecer. Antes da entrega, comparar efetivamente as capturas com as referências. Essa exigência também vale para os próximos blocos desta conversa. A revisão visual final encontrou e corrigiu larguras e ordem de controles da Consulta, contornos e glifos, dimensão e fundo do modal de layout, informações secundárias que afastavam os gráficos dos KPIs, altura da cronologia e composição do MES. Os controles adicionais continuam acessíveis; os modais de detalhes foram preservados. Novas páginas incluem ativação no frontend: o Dashboard MES aparece no menu e nos atalhos com a mesma permissão `view_mes_alerts` da central.

As provas locais usam dados sintéticos. Não inferir validação integrada ou capacidade remota dessas capturas. O MES oferece sete dias reais com agregados completos e paginação no servidor. O filtro de responsável só habilita quando existe atribuição explícita no resumo completo; último operador não é responsável. Não há migrações, mudanças de plano, novos recursos ou créditos nesta revisão.

Estado deste commit: implementação local e comparações prontas para os gates oficiais. A publicação só é válida após os checks do SHA exato, o contrato do Supabase e o build MAIN da Cloudflare; conferir build-info.json em leoflow.net contra o merge e executar as verificações públicas e posteriores. Os SHAs exatos, PR e recibos finais são registrados no checkpoint durável da conversa após a criação do commit e do merge, evitando outro release apenas para atualizar este texto.

Comandos de identidade: pwd; git rev-parse --show-toplevel; git remote -v; git status --short --branch; git rev-parse HEAD. Não trabalhar no diretório Capacit Controle de Pessoas. Confirmar main remoto novamente antes da integração.

O checkpoint durável deste bloco está em /Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/leoflow-reference-block1-20261102/. A galeria compara cada referência com antes/depois nos dois temas. Não reativar a automação de capacidade ou iniciar novas sessões sintéticas de carga. Depois da publicação, aguardar o próximo bloco do usuário.

---

## Histórico preservado de capacidade e publicações anteriores

As instruções e os estados abaixo são históricos, superados pelo escopo focal acima. Não executar os antigos próximos passos de capacidade sem uma nova orientação do usuário.

# Revisão completa das referências — 2026-11-02

Objetivo atual: refazer a composição das páginas conforme as50referências do usuário, preservando funcionalidades e detalhes, e publicar pelo fluxo oficial emleoflow.net. O teste200sessões continua suspenso.

- Repositório: Gilsantosz/ac-prod; checkout /private/tmp/leoflow-design-complete-20261102.
- Branch: codex/leoflow-design-complete-20261102; base/main confirmada94f365f9a7d857a539ca0343ad7026e97f16c9ba.
- Inventário:41rotas;38composições locais verificadas;3componentes em espera testados em harness, com redirects preservados;50referências;451PNGs pareados;zero pendências na matriz.
- Fonte e evidências: docs/design-revision/route-coverage.json, comparison-gallery.html e checklists por área.
- Local: lint/typecheck/build/limite de carregamento passaram. Provas de navegador usam dados sintéticos/rede isolada. Detalhes/modais e guardas comparados por hash. Testes iniciais sob concorrência tiveram timeouts, documentados com reexecução controlada; checks oficiais do SHA final ainda necessários.
- Cloudflare: conta ba7c0b12a6721edd8f4395e4b49da264, Worker ac-prod2, trigger oficial6f393a53-9081-45ea-ade1-2b225f18c8ea. Comparar build-info público exatamente com mergeSHA após todos gates.
- Supabase: produção uozuzdfvnufsjsonswag; capacity-test smnsihksrhzbkhcbdjfu. Nenhuma migration ou novo recurso nesta revisão. Única leitura adicional: limites de data de NC antes de range/count.
- Restrições: sem novos créditos/infra pagos, sem contornar Actions/RLS/billing; não reativar testes de capacidade nem automação pausada. Não executar envios ou inserir dados reais durante QAvisual.
- Próxima unidade: commit/PR desta revisão, checks oficiais do head, merge com expected_head_sha, gates do mergeSHA, Cloudflare oficial, prova pública e workflows após publicação.

---

# Checkpoint de retomada — LeoFlow, meta de 100 máquinas

## Estado atual — 01/11/2026, após a publicação dos PR293 e PR294

**Trabalho ativo. GO100 ainda não comprovado.** Esta seção substitui os estados antigos abaixo. O alvo é o aplicativo real **https://leoflow.net**, Worker **ac-prod2**, Supabase de produção **uozuzdfvnufsjsonswag**, repositório **Gilsantosz/ac-prod**. O app foi conferido autenticado no setor **LSM**. As melhorias são destinadas a esse produto e domínio.

### Release publicado e comportamento real

- O [PR293](https://github.com/Gilsantosz/ac-prod/pull/293) foi integrado no merge **355f9269fd8211d12893ac1f1b8e21d750be9281**, preservando a main paralela **738fbdbe36b8d71297e18d29f5bd4f49baab3a20** e suas mudanças de navegação. Os **12 workflows do PR e 8 push workflows da main** passaram; 4.242 testes unitários em 473 arquivos, 150 casos browser com flags OFF, 3 skips preexistentes e 2 casos paginados isolados. O gate do contrato do banco da main passou no job124739402307.
- Cloudflare oficial: build **7b605076-c941-4aca-a812-fda184284b2f** SUCCESS, deployment **63e01705-4956-47cc-ac62-44ffabb0553a**, versão **dc0beb6a-d44f-47c3-8cf5-9dcfdd6c447c**, **100%**. O `build-info.json` serviu exatamente o merge, build03:48:15.005Z; o navegador autenticado executou **/assets/index-C4lPUy3R.js**, igual ao artefato do build. Prova sanitizada: `evidence-20261101-dashboard-batch-v2/production-release-proof.json`.
- Em **LSM, 31/10/2026**, o histórico concluiu sem falha. O dia manteve **724 peças**; o acumulado de outubro passou do total incompleto21.936 para **135.536 peças**, incluindo113.600 operações auditadas antes ausentes. Esses totais de indicadores não representam113.600 peças físicas distintas. Não houve gravações sintéticas de negócio em produção.
- Pós-publicação: run41270340315/job124742637660 e run41270340349/job124742644795 **SUCCESS**, tentativa2. As tentativas1 falharam por SHA antigo antes da propagação e permanecem no histórico; `browser-exports` segue o skip da condição existente do workflow. O build automático antecipado falhou pelo gate de CI ainda em execução; o build oficial acima foi iniciado somente depois dos gates aprovados, sem bypass.
- A publicação anterior do [PR292](https://github.com/Gilsantosz/ac-prod/pull/292), merge28eb7ffbd5473c780aee00c7c383fa154289efb2, permanece ancestral e preservada. Não reutilizar seus relatórios como medição do novo SHA.

### Banco e protocolo de histórico

A leitura por lote v2 mantém a v1 e executa manifesto inicial, uma parte autorizada por vez e manifesto final. Tokens por lote, checksum das fontes e conferência de ator/setor/cancelamento impedem montagem parcial ou mistura entre revisões. Decimais são somados de forma exata; ordenação explícita `unicode-codepoint/1`, sem alegar identidade byte a byte com a collation de produção.

Migration/rollback **20261101023749_admin_completion_batch_reads_v2.sql**, gerador `scripts/capacity-test/generate-dashboard-batch-release.mjs --check`, contrato `tests/admin-completion-metrics/batch-contract.json`. Aplicação registrada no projeto de produção como **20261101031838**; versão lógica20261101023749, marcador ready e MD5 **dad937f53e80b5aa50c7e12c2e73534f**. São cinco funções aditivas de leitura/metadados. A v1 privada **922d2731ecb1823d871bf0a59d3bb6cf** e wrapper **3120cbcdd9f6b80fdc6869b258b6a95b** foram preservados, assim como RLS e regras de negócio.

Prova das APIs instaladas, contexto real `authenticated` e LSM, timeout SQL8s: **14/14 lotes**,16 chamadas,9.931 linhas,113.600 operações, todos os tokens de escopo e checksum final iguais; máximo6.254ms de ida e volta pelo MCP. Isso é uma leitura de um ator via SQL, sem prova de100 sessões HTTP. A validação nativa com2 lotes de3.500 peças incluiu CSV/admin, imagens/B1,3.500 apontamentos,104 manuais não relacionados, JSON integral igual, rollback/reapply e mudanças por conexão independente. Evidências em `evidence-20261101-dashboard-batch-v2/`.

O VACUUM normal anterior terminou01:42:02Z, preservou44.196 decisões/projeções e hashes, mas não resolveu o timeout v1. Os candidatos monolíticos rejeitados e seus diagnósticos estão preservados fora da publicação.

### Correção complementar da edição de data

Na verificação real foi reproduzido `Período de análise inválido` ao digitar um ano intermediário, como0003. O construtor numérico de `Date` deslocava anos1–99 para1901–1999, invertendo a janela histórica. A exportação semanal também precisava respeitar o início do calendário e suspender a montagem de relatórios com seleção inválida.

O [PR294](https://github.com/Gilsantosz/ac-prod/pull/294), head **11a957ab1e92c53541517325ae3de6095407442b**, foi integrado no merge **9e903c6fcd251bc595d9c5174de3296c6c2218b6** e publicado. A correção preserva a data parseada, mantém a semana válida, apresenta o alerta existente para intervalo inválido e permite concluir a edição sem derrubar a página. Passaram os **10 workflows do PR e9 push workflows da main**,4.247 testes unitários em473 arquivos,151 casos browser OFF,3 skips preexistentes e2 casos paginados. O gate de banco passou no job124749334629. Os83 testes locais relacionados (15 de período), lint, tipos e browser real390/1280 também passaram. A fixture antiga da exportação foi corrigida para localizar os cabeçalhos Produzido/Unidade e conferir quantidades numéricas no Excel reaberto; a falha anterior permanece registrada.

Cloudflare oficial: build **7b084b5b-d043-4d1c-8c9f-83a7d8ad2005** SUCCESS, deployment **ee2e880f-26d9-40f3-882c-79955c453608**, versão **59a979a1-5821-4a64-be03-c9ababf63d07**,100% do tráfego. O `build-info.json` em **https://leoflow.net** serviu o merge9e903c6, built **2026-11-01T04:40:49.761Z**, e o app autenticado executou **/assets/index-BbO55WED.js**, igual ao build. A edição nativa do ano para0003 preservou o painel e permitiu voltar a2026. O intervalo02/11→01/11 exibiu validação, preservou a página e permitiu voltar ao dia31/10, com724 peças/dia,135.536 no mensal e histórico concluído; zero novos erros de console. Os postchecks [41273783944](https://github.com/Gilsantosz/ac-prod/actions/runs/41273783944) e [41273783967](https://github.com/Gilsantosz/ac-prod/actions/runs/41273783967) passaram na tentativa2. As tentativas1 anteriores à propagação, com SHA355 antigo, foram preservadas. Prova sanitizada em `evidence-20261101-dashboard-date/production-release-proof.json`.

### Próxima prova de capacidade

**100 contas distintas logadas, todas consultando ao mesmo tempo; 10 produtoras dentre essas mesmas100: 3PCP de até3.500 peças/lote e7CSV.** Intervalo1.800s no cenário exigente e3.600s na comparação;20 arquivos/dia/máquina é referência de volume, sem ensaio diário já executado. Preservar20 ações humanas/s, polls e aberturas simultâneas, contando ofertas, falhas e tentativas. O harness agora aceita `machineTopology=producers-within-readers`: os10 uploaders pertencem aos100 leitores e reutilizam sua própria sessão; o observador técnico é separado. Passaram70 testes, incluindo8 de contagem/isolamento. O gerador de chegadas3+7 e a ligação às APIs cached-v3 ainda precisam ser concluídos antes do nominal. Os manifests antigos4+4 não certificam o perfil novo. Nenhuma nova chegada sintética remota foi admitida nesta unidade.

O gate histórico de10 leitores continua falho (25/120 ações bem-sucedidas,95 timeouts);25/50/100 não foram medidos. Não iniciar carga longa antes dos gates inferiores e de segurança. Homologação persistente registrada: **smnsihksrhzbkhcbdjfu / capacity-test**; reconfirmar SQL/Auth, identidade e custos antes de instalar/admitir carga. A limitação histórica `get_project →404` não prova que SQL/Auth estejam inacessíveis.

O cache de consultas continua **somente local**, sem migration instalada em homologação ou produção. O runtime congelado **/private/tmp/leoflow-real-core-cache-6uce2cpi** contém86 funções,57 relações,125 policies,12 views e82 ws_edges capturados; Auth é sintético e25 dependências/constraints fora do recorte de leitura foram omitidas. Não alegar equivalência de escritas industriais.

As provas nativas posteriores reproduziram os atributos dos34 papéis capturados, dono do banco `postgres`, `postgres` sem SUPERUSER e com BYPASSRLS, e leitores `authenticated` via `authenticator`. **12 casos de posse I/U/D/OLD-NEW** e **6 casos de configuração I/U/D** passaram, com4 DTOs,2 atores, rejeição40001 dos tokens antigos e preservação de recurso independente. **38 verificações de equivalência em1.000/20.000 peças** também passaram em PostgreSQL17 nativo, sem chamadas remotas; todos os clusters foram encerrados. Timings locais não certificam latência HTTP. As falhas iniciais dos harnesses (dono incorreto do banco; comparação de CONTEXT diagnóstico) e suas correções permanecem preservadas; o protótipo não foi alterado para fazê-las passar.

O fechamento local de `ws_relations` reproduziu uma falha de invalidação: um UPDATE desse metadado deixava8 entradas antigas. Nesse caso o conteúdo canônico permaneceu igual; não se afirma vazamento de dados. O candidato local agora invalida a autoridade em I/U/D e passou **9 casos nativos de configuração**,4 DTOs e2 atores. Resolver MD5 **39eef1a01aa93910f0672c6016bf21ba**; candidato SHA256 **b238557a78a7a0089610943558e1a7329b06562f8d765361bc37f3f1513eddb8**. A versão congelada original permanece intacta.

Os guards semânticos foram comparados por leitura à homologação real: **86/86 funções** em14 atributos (ACL canônica por permissões, sem depender da ordem do array), **57/57 relações e125 policies**, **51/51 triggers**. Em PostgreSQL nativo passaram **27 verificações de funções**, **36 de relações** e **18 de triggers**, incluindo DDL indevido, ACL, RLS, defaults, owners, overload, índice inválido, rollback e manutenção sem alteração semântica. As36 de relações usam o mesmo hash de dois objetos nativos completos; não equivalem a57 relações nativas completas, porque o bootstrap omite dependências industriais externas. Todos os clusters dessas provas foram encerrados. Esses guards ainda são WIP privado, sem migração ou ativação remota.

O fechamento nativo posterior passou: **48 cenários distintos de preenchimento atrasado**,4 DTOs×12 mudanças, em duas execuções complementares (28+20), **38 verificações de manutenção/rollback**, incluindo TRUNCATE nas21 relações com invalidação, e **32 pares de equivalência** nas dependências de evidência CSV/posse de volume,2 atores antes/depois. O rollback local removeu também o índice auxiliar, restaurou exatamente funções, ACL/RLS, views, colunas, constraints, índices e triggers anteriores, preservou os dados sintéticos e permitiu reaplicar com flags OFF. Todos os clusters foram encerrados. Evidência sanitizada: `evidence-20261101-consultation-cache/native-closure.json`. As tentativas iniciais de harness permanecem preservadas: observação de locks, rollback atômico de RPC40001, reposição da linha antes do DELETE e visibilidade canônica após mudança de grafo. O candidato não mudou para corrigir essas expectativas. Não alegar uma única execução ininterrupta de48 nessa evidência.

As fixtures portáteis estão em `tests/consultation-cache/`. A simulação local do transporte CI passou as7 suites do baseline39eef, com34 papéis e28 memberships ADMIN/INHERIT/SET iguais ao ambiente real, todos os bancos encerrados. O candidato com reativação protegida passou17 checks, incluindo27 funções/APIs completas,84 triggers de invalidação+2 de entrada e rejeição do instalador completo em schema parcial antes de DDL. A configuração de qualificação dos guards é explícita. Evidências sanitizadas em `portable-baseline-proof.json` e `guarded-reactivation-proof.json`; são provas locais, sem GitHub Actions oficial antecipado.

A revisão seguinte reproduziu uma falha real ainda não coberta: alterar a posse de `operator_sessions` removia a peça da API canônica, mas o cache mantinha a resposta, com revisão inalterada e catálogo válido. A correção final `complete-scope-fix.sql` usa autoridade global conservadora para posses sem mapeamento específico, uma vez por transação e sem varredura do grafo por linha. **MD5 do corpo1ec06e5c6b4fb7ff457b07415cd20bc6**, SHA256 do arquivo **8221dafd7fa273d1973ef5f363e487ac4198176f0115b83e4b6545b1d44184e1**. Passaram4 cenários I/U/D/troca de referência e64 pares completos de DTOs,2 atores antes/depois, com tokens antigos rejeitados e todos os clusters encerrados. Evidência `unmapped-ownership-closure.json`. As provas39eef acima não são apresentadas como execução do source final1ec06e; o CI final deve repetir todos os gates.

O gerador produz instalação/rollback de homologação fora das migrations de produção, com preflight86/57/51 e34/28, pós-condições e flags OFF. Candidato guardado **fb10be24c05d21b1f8674b73c3d78edd72af2151b4b2671731adfa589edf8ac3**; contrato e hashes em `tests/consultation-cache/generated/contract.json`. O cache ainda não está instalado remotamente.

Próxima unidade: enviar o pacote para PR draft e concluir o CI no SHA exato; testar roundtrip do instalador/rollback guardados em capacity-test, instalar OFF, concluir vínculo das APIs cached-v3 ao cliente/harness e executar1→10→25→50→100. Só depois preparar os originais3PCP+7CSV e os ensaios30/60min. A invalidação global conservadora deve ter seu custo medido. As provas HTTP e GO100 continuam pendentes; não promover o protótipo sem esses gates.

### Estado durável, saldo e restrições

Raiz privada: **/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3**. Política `leoflow-quota-policy.json`; protocolo `leoflow-new-capacity-protocol-20261031.json`; diagnósticos de produção `leoflow-production-history-20261101/`; diagnóstico de data `leoflow-dashboard-date-20261101/`. Arquivos privados não entram em Git.

- WIP original: `leoflow-wip-cc50b9b-20261030T1634Z.tar.gz`, SHA256 **54139fd37d45cbc1ea91baccefbccb38af0026d06a64000c127843e4b61004b4**.
- Prova congelada cache/RLS: `leoflow-real-core-cache-proof-20261101T0053Z.tar.gz`, SHA256 **77cca3d8513cca801d084bdeff781af5ed02f5bc709be5ecd9b9e93831dcd829**; não modificar o runtime/input congelado.
- Snapshot privado do painel: `leoflow-dashboard-history-wip-20261101T0249Z.tar.gz`, SHA256 **228848293a08f1ced7ac51a2d06e6dd8b2d8a3535598de358d2eaeb9e4928538**; o código final está no PR293.
- Provas nativas: `leoflow-native-role-parity-dbowner-20261101T0334Z/`, `leoflow-native-config-role-parity-20261101T0337Z/`, `leoflow-native-scaled-role-parity-primary-error-20261101T0353Z/`; cada resultado lista papéis e clusters encerrados. A política aponta aos JSONs atuais.
- Snapshot durável dessas provas e dos primeiros guards: `leoflow-native-cache-closure-20261101T0417Z.tar.gz`, SHA256 **6921306c8f90146185e7af71dfb9b49ccd8ca96fabeea4fe05fa2060f3ba1923**. Os guards posteriores de relações/triggers ficam em `leoflow-cache-relation-baseline-20261101T0421Z/` e `leoflow-cache-trigger-baseline-20261101T0436Z/`; devem entrar no próximo snapshot antes de pausar. O snapshot complementar `leoflow-native-cache-closure-20261101T0500Z.tar.gz`, SHA256 **e6e1aac62451195bd540beccfea3dcbdfe76bc11bb5d3e2e0acb3785ae6190db**, preserva99 arquivos, incluindo os guards posteriores, todas as tentativas e as aprovações48/38/32. Todos os membros foram verificados por hash. A portabilidade em execução grava em `leoflow-portable-cache-proof-20261101T0503Z/` e diretórios temporários identificados nos resultados.
- Protótipos não versionados `.history-*-runner.mjs` e `history-performance-probe.mjs` têm caminhos privados e ficam fora dos commits. Preservar o checkout sujo do usuário em Downloads/AC.Prod e o CWD Capacit em Downloads/Controle de Pessoas; não clonar ou trabalhar LeoFlow ali.
- Última reconciliação de homologação registrada:20 jobs concluídos,0 não terminais/leases; reconsultar antes de novas admissões. Nenhuma flag/cron de jobs aceitos foi alterada nesta correção.
- Saldo semanal recarregou de4% para100% em01/11 às02:33:39UTC; leitura recente89% restantes. O agente não solicitou reset nem comprou créditos. `phase=active`; autorização posterior de continuar até recarga em1% preservada na política; a antiga regra30/80 abaixo é histórica nesta execução. Ler a janela real10080min antes de cada unidade; ausências não são zero.
- Actions: teto autorizado registrado no estado privado. Nenhum novo crédito/recurso pago Supabase. Não contornar CI, RLS, contratos ou billing; pagamento e credenciais permanecem sob entrada manual do usuário.

```sh
cd /private/tmp/leoflow-production-history-20261101
pwd
git rev-parse --show-toplevel
git remote -v
git branch --show-current
git status --short
node scripts/capacity-test/generate-dashboard-batch-release.mjs --check
npx vitest run src/lib/dashboardPeriod.test.js src/lib/dashboardGoalAnalysis.test.js src/lib/dashboardExternalCompletionRanges.test.js src/components/dashboard/ExportMenu.test.jsx src/lib/reports/productionAnalysisReport.test.js
node scripts/dashboard-goal-kpi-smoke.mjs
```

## Registro histórico de30/10 — conservar evidências, não usar como estado atual

Preparado em **30/10/2026, 16:13 UTC / 13:13 BRT**; pausa efetiva às **16:43:17 UTC / 13:43:17 BRT**, com **30% semanal restante**. O desenvolvimento de capacidade está **pausado até saldo > 80%**. A única atividade posterior é finalizar a publicação parcial já autorizada pelos gates existentes. **A meta de capacidade ainda não foi atingida.** A retomada deve continuar procurando uma alternativa verificável até GO, dentro das regras de saldo e custo. Os registros históricos abaixo conservam seus horários; o snapshot de pausa e a seção final prevalecem sobre o preparo inicial.

A evidência estruturada está em [resumption-quota-go-checkpoint.json](evidence-20261029-100-machines/resumption-quota-go-checkpoint.json). O arquivo operacional `/private/tmp/leoflow-100-machines-current-state.md` contém trechos históricos: o código, a matriz e as aplicações mais recentes abaixo prevalecem. O preparo inicial usou fontes locais; as atualizações posteriores do coordenador incluem saldo real e o postflight Auth isolado identificado abaixo.

## Saldo e automação

- A regra usa **percentual semanal restante**, não percentual utilizado: pausar quando **restante ≤ 30%**; retomar somente quando **restante > 80%**. Exatamente 80% ainda não satisfaz a regra gravada.
- A transição foi confirmada pelo `get_usage_limits`: **30% restante / 70% utilizado**, em **30/10 às 16:43:17 UTC**. Durante a finalização da entrega a leitura seguinte confirmou **27% restante / 73% utilizado**. A fase permanece `paused_for_weekly_quota`; a política durável guarda os horários e a leitura mais recente.
- Automação **`leoflow-saldo-semanal-e-retomada`** confirmada **ACTIVE**, a cada cinco minutos, direcionada a este chat. O coordenador reconsultou o card e o registro da automação às 16:20 UTC. A política está em `/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/leoflow-quota-policy.json`.
- A automação deve ficar silenciosa quando nada exigir ação e notificar a mudança relevante, a pausa, a retomada ou um bloqueio que dependa do usuário. Não existe data de reset garantida neste checkpoint: conferir o saldo real, sem inferi-lo pelo relógio.
- Chegar ao limite de saldo não autoriza declarar o objetivo concluído, publicar trabalho sem gates ou apagar recibos. Antes de pausar, interromper novas admissões de ensaio e reconciliar qualquer carga já iniciada. O consumidor durável já aceito é independente da aba e da sessão deste agente; não mudar suas flags por hábito. `external_enabled=false` só bloqueia novas admissões e **não** pausa a classe já aceita; `consumer_enabled=false` pausa todas as classes.
- O usuário autorizou **publicar uma melhoria parcial validada com as flags novas desligadas**, inclusive na preparação da pausa em 30%, se os gates de release do SHA exato passarem. Isso não depende de já haver GO100 e não autoriza alegar essa capacidade. Protótipos WIP permanecem fora da publicação; CI/billing e credencial de build não podem ser contornados.

O `pause_snapshot` na evidência JSON registra a transição efetiva:

| Campo de pausa | Valor a preencher no momento real |
| --- | --- |
| Saldo semanal restante e horário da leitura | 30%, 16:43:17 UTC; leituras posteriores na política durável |
| Novas cargas/admissões encerradas | Sim, nenhuma nova carga de capacidade após a transição |
| Jobs aceitos, leases, cron e recibos reconciliados | 20 sintéticos concluídos, zero não terminais, zero leases às 16:43:54 UTC; cron preservada |
| SHA, branch e alterações locais preservadas | Base medida1383; branch `codex/leoflow-100-machines`, WIP congelado com hash e backup privado descritos abaixo |
| Último relatório e resultado dos gates | Formal1383 preservado; publicação parcial aguardando checks do SHA final |
| Estado da automação e próximo checkpoint | ACTIVE, somente saldo durante pausa; próxima unidade real-RLS/cache congelada antes de implementar |
| Commit do checkpoint | `2acea58245b93450af46921273b64f7eb86dde6f`; SHAs posteriores e eventual publicação na política durável |

## Identidade e versão

| Camada | Estado registrado |
| --- | --- |
| Repositório correto | `Gilsantosz/ac-prod`, remote `https://github.com/Gilsantosz/ac-prod.git` |
| Checkout de implementação | `/private/tmp/leoflow-100-machines-20261029` |
| Branch | `codex/leoflow-100-machines` |
| SHA de entrega | Ponta remota do PR292 e política durável após o push; `cc50` é histórico e `1383` continua sendo a versão medida do backend/aplicação |
| PR | [#292](https://github.com/Gilsantosz/ac-prod/pull/292), draft segundo o último registro do coordenador |
| Homologação persistente | Supabase `smnsihksrhzbkhcbdjfu`; SQL e Auth funcionam, apesar da limitação `get_project → 404` |
| Produção | `https://leoflow.net`, Worker `ac-prod2`, Supabase `uozuzdfvnufsjsonswag` |
| Última versão pública registrada | `f86e440dc1dd000c90e42613aed2b24c5123114a`, leitura HTTP 200 às **16:29:54 UTC**, corpo/hash em `production-build-info-prepause.json` |

Preservar o checkout sujo do usuário em `/Users/gil/Downloads/AC.Prod` e o CWD de outro produto `/Users/gil/Downloads/Controle de Pessoas `. Não clonar, editar ou aninhar LeoFlow nesses diretórios por engano. Não usar `reset --hard`, `clean` ou descarte de WIP para “preparar” a retomada.

Os commits `b3205cd8…`, `b76cd674…`, `116860bf…` e `1383b71f…` representam etapas distintas. A cópia medida do canário b76, `/private/tmp/leoflow-capacity-measured-b76cd6745e8a`, e seus relatórios continuam congelados. Não atualizar o SHA de um relatório antigo para fazê-lo parecer uma medição nova.

## Última matriz formal, com protocolo corrigido

Fonte: `/private/tmp/leoflow-readonly-formal-1383b71f4a55/report.json`, SHA-256 **`f3442bfc643caa85b90e7c9c1da216df87546280b95daf91d77408135079d4af`**. Uma cópia sanitizada e verificada está em [readonly-formal-1383-report.json](evidence-20261029-100-machines/capacity-test/readonly-formal-1383-report.json); ela não contém JWT, chave ou senha. O manifest da pasta privada aponta ao SHA 1383, usa `readTimeoutMs=8000`, período humano de 5 s e polls de 4,0–4,2 s.

É uma matriz **somente de leitura**, de 60 segundos por perfil, sobre recurso popular existente de 1k, com PCP=0 e CSV=0. Ela não certifica a carga mista nem o ensaio de 30/60 minutos. O campo de período de produtor de 60 s no manifest histórico é inativo nessa matriz e não substitui a cadência nominal de 600 s.

| Perfil | Resultado observado |
| --- | --- |
| 1 leitor, relatório às 15:58:36 UTC | **12/12 ações humanas**, p95/p99 1.246,69 ms; 14/14 polls; zero timeout/drop/429; oráculo antes/depois e isolamento passaram; fila final zero; perfil de API passou |
| 10 leitores, relatório às 16:00:32 UTC | **25/120 ações humanas**; 95 timeouts; p95/p99 de aceitação não limitados, `null`; observado entre iniciadas p95 8.002,32 ms; zero drop/429 |
| Abertura inicial com 10 leitores | 10/10 concluídas, mas p95/p99 **5.393,90 ms**, acima das metas de leitura |
| Polls com 10 leitores | 140 oportunidades: **8 gated** antes da revisão inicial, **132 elegíveis/HTTP reais**, 28 sucessos e 104 timeouts; todos os dez escopos chegaram a uma revisão inicial e tiveram polls posteriores |
| Observador no perfil de 10 | Baseline passou; `final_passed=false`; dois timeouts de amostragem da fila; snapshot final da fila zero; isolamento antes/depois passou |
| 25 / 50 / 100 / 150 / 200 | **Não executados** nesta matriz, pois o gate parou em 10 |

O relatório histórico guarda somente booleanos de integridade. Portanto `final_passed=false` **não identifica se houve timeout, falha de transporte ou falha de assertion**; não afirmar corrupção nem integridade final comprovada a partir desse campo. O coordenador informou uma alteração posterior ainda sem commit: diagnósticos sanitizados de baseline/final por índice de operação, com duração, número de requests, código local/servidor e status, sem contexto, body ou texto de erro do servidor. Os testes dessa alteração estavam em andamento no último informe. Ela não retroage ao relatório 1383 nem explica seu booleano final.

O protocolo do SHA 1383 conserva todas as chegadas humanas e seus prazos desde `offeredAtMs`. Compartilha somente a consulta inicial em voo por sujeito/sessão/setor/recurso, conta cada HTTP físico uma vez e impede que erro antigo apague revisão nova. Poll gated usa `success:null`/HTTP zero, não é contado como sucesso HTTP e tem bucket e cobertura próprios. O cenário saudável mantém os polls agendados; não reduzir a taxa para obter PASS. Os resultados anteriores de b320/116860, com 1/120 e 119 timeouts em dez leitores, continuam preservados como históricos.

## Carga mista nominal confirmada pelo usuário

**Um arquivo novo por usuário produtor a cada 600 s**, com quatro PCP e quatro CSV. Cada CSV se refere ao **mesmo batch canônico** do PCP correspondente; não preparar uma segunda composição só para o CSV.

| Janela | Chegadas por produtor | PCPs novos | CSVs pareados | Originais se cada PCP tiver 1k |
| --- | ---: | ---: | ---: | ---: |
| 30 minutos | 3 | 12 | 12 | 12.000 |
| 60 minutos | 6 | 24 | 24 | 24.000 |

Manter **100 leitores, 20 ações humanas/s** e aproximadamente **24,4 polls leves/s** em estado saudável. O intervalo antigo de 60 s por produtor é planejamento de estresse histórico; não reutilizá-lo silenciosamente como nominal.

O preparador nominal é `tests/load/leoflow-capacity-prepare-arrivals.mjs`: produz somente arquivos/manifest locais. O controlador faz upload original, criação e begin na chegada medida, registra a expectativa por sessão própria do observador antes do stage/accept e publica o mesmo recibo ao CSV. Os journals persistem tentativa, path/hash, batch reconhecido, receiving e registro da expectativa. ACK incerto exige conciliação, sem retry de mutação ou recriação de lote.

Continuam pendentes os volumes 1k/5k/10k/20k, poucos/muitos faltantes, equivalência por quantidade e imagens sob carga integrada. Registrar bytes, linhas, peças, decisões e imagens separadamente. Distribuir igualmente os quatro volumes pode criar 108 mil originais em 30 min ou 216 mil em 60 min; revisar a amplificação em tabelas/índices/projeções e quotas antes de provisionar essa população.

Não houve aumento de hardware nem de custo. O último painel citado mostrou Micro/1 GB RAM e disco configurado de 2 GB com cerca de 1,31 GB utilizado. O input de 4 GB foi recusado pelo mínimo de 8 GB e a edição foi cancelada, sem salvar. Reconsultar capacidade/armazenamento e o escopo da autorização sem custo na retomada; não presumir expansão já disponível.

## O que já foi comprovado e preservado

- **Worker:** `20261030151930_durable_preview_wait_before_parent_lock_v1.sql`, aplicado em staging como `20261030152059`; SHA-256 `6e3c375e5ca7a1f4590dbc05dcb4efb74bb45e2c0d6f0a80afb5dc3207e65263`. Espera legítima de PCP é detectada por MVCC antes do parent SHARE lock e revalidada sob lock; espera limpa só erro corrente/consecutivas. Histórico append-only permanece. Worker final MD5 `0c7ad09061233c2d466a5a577578e53c`.
- **Policy de cabeçalho:** `20261030151120_promob_batch_read_initplans_v1.sql`, live `20261030152243`; SHA-256 `042e0b2f2bea51d89551f63d1f2d2bd165cb856900509a6c649a46b8af17b415`; qualificação final MD5 `ce8997ab91af82d6b68459b75676b928`. Fórmula de autorização preservada; 96 comparações de visibilidade e 118 checks locais passaram. Não alterar migrations já aplicadas.
- **Early IF de ator/setor:** `20261030151951_actor_early_if_capacity_v3.sql`, live `20261030153020`; SHA-256 `5f4525c2194572c81759db1ca4e648868d0627d55b6bbe2d2e55832da12faeec`. Status/details/context/proof e journal foram verificados após a aplicação, conforme evidência local. Não reusar a expectativa antiga da proof 33315 ao mudar esses helpers.
- **Canário b76:** quatro PCPs de 1k e oito imagens/B1 terminaram; os PCPs levaram aproximadamente 606–629 s. Os quatro CSVs falharam com 55P03 antes do fix do worker. O canário original **continua marcado como falho**; o upload original havia sido pré-arquivado no setup e não entrou na medição dessa fase.
- **Recuperação explícita dos mesmos quatro CSVs:** `/private/tmp/leoflow-preview-recovery-b76-151930/report.json`, 15:24:32–15:29:13 UTC. Sucesso e oráculo independente passaram: 4.000 originais, 3.960 concluídos, 40 faltantes, 40 solicitações abertas e oito imagens. Zero unfinished, duplicações, produção/leituras de operador, expedição inferida ou substitutos automáticos inesperados. Isso é prova funcional de recuperação, não GO de capacidade.
- **Regressões:** o rerun do SHA **1383**, em checkout congelado separado, passou **4.085/4.085 testes, 467 arquivos**. Lint, tipos, build de validação e orçamento de carregamento passaram. O build usa placeholders públicos e flags novas OFF; nenhum deploy. O primeiro comando de orçamento carecia do manifest; o build foi refeito com `--manifest`, sem alterar o orçamento. Evidência `validation-1383-and-observer-diagnostics.json`. Followups incluem 13 testes do monitor, 30 do refresh V2, 59 Node do harness, 235 checks duráveis integrados com reapply/rollback/drift, 118 da policy e 26 de concorrência PostgreSQL nativo. A fonte completa e as limitações estão em `evidence-20261029-100-machines/local-validation.json`.
- **Browser:** houve provas sintéticas/interceptadas separadas; no canário real o desktop e o progresso DOM passaram dentro do recorte observado, mas o mobile 390 px falhou no orçamento de navegação de 5 s. Nenhum desses resultados certifica o browser com 100 clientes sob carga mista. Preservar os diagnósticos, tarefas longas e memória ainda pendentes.

## Alternativas locais — nenhuma aplicada

1. **Cache privado por recurso/coorte:** proposta em `docs/performance/leoflow-consultation-cache-prototype.md`; SQL experimental em `tests/database/prototypes/leoflow-consultation-cache-v3.sql`, testes em `tests/database/leoflow-consultation-cache-prototype.test.mjs` e fixture `tests/database/fixtures/leoflow-consultation-cache-scope.sql`. Não é migration, não está READY e não foi aplicado. A prova local do mecanismo passou 34 checks/1k; a prova PostgreSQL nativa passou 41 checks, incluindo publicação tardia V1 após V2, `ANALYZE`/`VACUUM`, tentativas de poisoning e `TRUNCATE`. A cell RLS ainda é simplificada; isso não prova equivalência de coorte real. O orçamento proposto é **32 entradas e 8 MiB de payload por alvo**, contando todas as coortes pelo owner; a whitelist tem no máximo dois alvos, portanto o teto agregado proposto é **64 entradas e 16 MiB**, além de índices/overhead. O lock é por recurso. Faltam bootstrap com RLS completo real, equivalência 20k, gates de concorrência nativa, fechamento dos invalidadores auxiliares e de manutenção/TRUNCATE, prova dos limites/limpeza e rollback. Flags devem começar desligadas; não aceitar GUC/JWT/escopo fabricado ou payload de cache fornecido pelo cliente.
2. **FK/escopo de features:** `/private/tmp/leoflow-feature-scope-diagnostic.mjs`, `leoflow-feature-scope-diagnostic-tail.mjs` e `leoflow-feature-scope-diagnostic-1000.json`. São 22 checks locais/1k e cerca de 1,95× na feature query, não no RPC nem na capacidade. A fixture contém oito dependências reais de Auth/workspace, mas a policy permissiva de consulta é simplificada; ainda não é gate completo de RLS. O catálogo real em `/private/tmp/leoflow-cache-proof-live-catalog.json`, `leoflow-cache-proof-dependency-functions.json` e `leoflow-cache-proof-dependency-config.json` ainda precisa ser integrado. Não existe migration FK pronta/aplicada.
3. **Guard headless e captura única de setor:** WIP pausado, somente em `/private/tmp/leoflow-context-trust-owner-acl-fast-candidate.sql`, `/private/tmp/leoflow-headless-definition-transition.json` e arquivos `leoflow-headless-*`. O filename CLI `/private/tmp/leoflow-headless-review/supabase/migrations/20261030154408_durable_context_guard_sector_once_v1.sql` está **vazio**, não é entrega pronta. Os 22 negativos do guard e microperfis não substituem a matriz de release. Antes de promover, carimbar baseline/candidato com a mesma versão 151951 e validadores verdadeiros; atualizar **duas** entradas do status seal (trusted e WS), uma entrada WS do journal20, a expectativa exata de WS na proof, e provar lease/fencing/revogação/rollback reverso. Nenhuma cache insegura entre transações foi aceita.

No preparo deste checkpoint havia alterações locais em `tests/database/leoflow-consultation-workspace-proof.test.mjs` e arquivos novos das propostas/cache/estatísticas. São WIP de outros agentes: preservar, inventariar e revisar antes de um commit. Não adicionar tudo indiscriminadamente nem executá-los como se estivessem aprovados.

## Gates de GO e de publicação

| Gate | Situação e próximo critério |
| --- | --- |
| Capacidade mínima | **NO-GO atual**: dez leitores ainda falham. Escalar 1→10→25→50→100 apenas com evidência do mesmo SHA; 150/200 depois de 100 aprovado, para localizar o próximo limite |
| Latência de leitura | Sob carga mista mínima: resumo, primeira página e faltantes com p95 ≤ 2 s / p99 ≤ 5 s, incluindo falhas/timeouts. Não usar percentis só de sucessos |
| Execução mista | Pendentes rodadas nominais de 30 e 60 min, 600 s por produtor, backlog limitado e drenagem medida; corpus novo por chegada, sem repetir arquivo em ciclo |
| Cliente e durabilidade | Interação/filtros locais p95 ≤ 200 ms; recibo p95 ≤ 2 s após arquivo integral persistido; progresso/conclusão visíveis p95 ≤ 5 s; DOM/browser correlacionado e revisão identificada; zero perda, baixa indevida, vazamento, duplicação ou job válido terminal no nominal |
| Integridade | Oráculo independente por fonte/identidade/quantidade/roteiro/imagens; zero produção ou leituras de operador fabricadas, expedição inferida, substituto automático indevido ou jobs presos; validar cenários de falha e recuperação |
| GitHub, SHA 1383 | Evidência às **16:11:18 UTC**: run `41085365013`, job `124164994920`, runner vazio e **zero steps executados**; falha de billing/pagamentos/spending limit antes da execução. Há registro de job, mas nenhuma execução aprovada; quality/database skipped. [Run](https://github.com/Gilsantosz/ac-prod/actions/runs/41085365013) |
| Cloudflare | Deploy command configurado como `node scripts/deploy-leoflow-gated.mjs`; `GH_TOKEN` de build ausente no último inventário do coordenador; wrapper em main/execução remota não comprovados. Manter fail-closed. A configuração do comando em produção foi alterada nesta tarefa, mas não houve nova publicação de aplicação |
| Versão servida | Último registro público ainda f86, não o SHA da branch. Após eventual merge/release, exigir CI aprovado no SHA exato, build Cloudflare concluído e `/build-info.json` servido com o mesmo SHA |

**GO100 e publicação parcial são decisões distintas.** A primeira exige toda a prova de capacidade acima. Uma melhoria parcial já validada pode ser publicada com flags novas OFF e os gates exatos aprovados, mantendo explícito que 100 máquinas ainda não foram certificadas. No estado registrado, os gates de CI/build continuam bloqueados.

Não aumentar timeout/budget ou retirar auth/RLS para esconder custo. Não trocar o comando de deploy por `wrangler deploy` para contornar o gate. Billing, credencial de build e capacidade são bloqueios distintos; testes locais não resolvem nenhum deles automaticamente. O usuário autorizou um teto do Actions, registrado somente no estado local restrito; a autorização de infraestrutura continua limitada à expansão sem custo adicional.

## Sequência e comandos de retomada

1. Conferir saldo semanal real **> 80%**, estado da automação e o snapshot da pausa. Atualizar o checkpoint antes de iniciar novas cargas. Revalidar identidades, ambiente e versão: fatos de serviço e credenciais expiram durante a pausa.

```sh
cd /private/tmp/leoflow-100-machines-20261029
pwd
git rev-parse --show-toplevel
git remote -v
git branch --show-current
git rev-parse HEAD
git status --short
node --test tests/load/*.test.mjs
```

2. Preservar WIP e relatórios. Conferir homologação `smnsihksrhzbkhcbdjfu`, flags, três validadores, proof, hashes, fila, leases, cron e sessões Auth atuais. Não reutilizar JWTs antigos. Reconciliar recibos pelo ID/path/hash antes de qualquer retomada; não recriar os quatro CSVs recuperados nem os batches do canário.

3. Escolher uma alternativa de leitura por vez, fechar os testes reais e seu rollback, gerar commit/SHA, vincular o observador ao mesmo código e registrar o catálogo. Repetir primeiro a matriz de leitura. Os comandos abaixo reproduzem o formato, mas **não** autorizam reaproveitar um manifest com SHA antigo quando HEAD/backend mudarem.

```sh
# Exemplo para o manifest histórico1383, somente se HEAD e marcador continuarem exatamente iguais.
# Carregar a publishable key no ambiente por mecanismo seguro; não colar seu valor ou senhas.
export LEOFLOW_LOAD_CONFIRM=staging:smnsihksrhzbkhcbdjfu
LEOFLOW_RESUME_OUTPUT="$(mktemp -d /private/tmp/leoflow-formal-resume-XXXXXX)"
node tests/load/leoflow-100-machines.mjs \
  --manifest /private/tmp/leoflow-readonly-formal-1383b71f4a55/fixture.json \
  --output "$LEOFLOW_RESUME_OUTPUT/report.json" \
  --matrix 1,10,25,50,100 --duration-seconds 60 --pcp 0 --csv 0 \
  --resources popular --cache unprimed
```

O runner precisa de `LEOFLOW_LOAD_PUBLISHABLE_KEY` já carregada com **somente** a chave publicável da homologação. A configuração privada está em `/private/tmp/leoflow-capacity-test-credentials.json`; usar apenas `project_ref` e `publishable_key`, ignorando qualquer campo antigo de senha/admin. Contas ficam em `/private/tmp/leoflow-capacity-fixture-20261030/accounts-209.private.json`, modo 0600. Não ler esses arquivos em comandos que imprimam conteúdo. Não usar service key.

4. Só depois dos gates inferiores passarem no novo SHA, rever armazenamento/quotas e preparar o corpus nominal local. Exemplo 30 min/1k; escolher um label nunca usado e um diretório novo. O comando prepara arquivos locais, não inicia carga:

```sh
LEOFLOW_RESUME_SOURCE="$(git rev-parse HEAD)"
LEOFLOW_RUN_LABEL=q30a
node tests/load/leoflow-capacity-prepare-arrivals.mjs \
  --directory /private/tmp/leoflow-capacity-fixture-20261030 \
  --output "/private/tmp/leoflow-arrivals-$LEOFLOW_RESUME_SOURCE-$LEOFLOW_RUN_LABEL" \
  --source-sha "$LEOFLOW_RESUME_SOURCE" --run-label "$LEOFLOW_RUN_LABEL" \
  --duration-seconds 1800 --producer-period-seconds 600 --pairs 4 --volumes 1000 \
  --scenario few_missing --max-batches 12 --max-pieces 12000 \
  --max-image-bytes 16777216 \
  --batch-a d457d08f-52a1-4685-98c4-2dd293981fb2 \
  --batch-b f8bd774a-c920-45f4-b4d4-4cfaaa590cbc
```

Revalidar esses batches A/B em homologação antes do uso. Para 60 min/1k: novo label/diretório, `--duration-seconds 3600`, `--max-batches 24`, `--max-pieces 24000` e orçamento de imagens revisto (duas imagens por PCP somam aproximadamente 18,7 MB). Não aumentar quotas dos volumes maiores sem revisar a população real.

5. Vincular marcador/oráculo/instrumentação ao SHA final e rodar primeiro 30 min, depois 60 min, com `--sessions 100 --pcp 4 --csv 4`, o manifest nominal correto e browser/DOM de desktop e 390 px simultâneos. O período vem do manifest preparado em **600000 ms**. Registrar filas, drenagem, fonte original/hash, phase receipts, B1, integridade, interação, tarefas longas e memória. Não usar o canário pré-arquivado como ensaio nominal de upload.

6. Tratar CI/billing e a configuração segura de `GH_TOKEN`, repetir os gates do SHA exato e revisar PR292. Está autorizada a publicação de **melhoria parcial validada com flags novas OFF**, mesmo com a meta de 100 ainda pendente, inclusive ao preparar a pausa por saldo. Excluir WIP, comprovar compatibilidade e testes da versão parcial, integrar/publicar pela via protegida e verificar o SHA servido. Registrar expressamente “capacidade100 ainda não certificada”. Habilitar caminhos novos e declarar GO100 somente quando os critérios correspondentes estiverem comprovados. Se o gate externo continuar bloqueado, preservar a entrega revisável e a evidência, sem bypass.

## Arquivos que não podem ser perdidos

- Relatórios formais: `/private/tmp/leoflow-readonly-formal-1383b71f4a55/` e `/private/tmp/leoflow-readonly-formal-116860bf8638/`; resultados históricos também em `docs/performance/evidence-20261029-100-machines/capacity-test/`.
- Canário original e journals: `/private/tmp/leoflow-paired-canary-b76cd6745e8a/`; browser/DOM: `/private/tmp/leoflow-paired-browser-b76cd6745e8a/`; recuperação: `/private/tmp/leoflow-preview-recovery-b76-151930/`.
- Evidência CI atual: `docs/performance/evidence-20261029-100-machines/github-1383-blocker.json`; validação local: `local-validation.json`; gate Cloudflare: `cloudflare-release-gate.json` na mesma árvore de evidência.
- Estado operacional temporário, política de saldo, protótipos e snapshots de catálogo citados acima. Copiar somente artefatos sanitizados necessários para a evidência versionada antes de uma limpeza do host; arquivos privados de contas/chaves nunca entram em Git.

O preparo inicial não fez commit nem usou rede. As atualizações posteriores registram leituras de saldo e o oráculo Auth isolado; nenhuma aplicação de SQL ou deploy foi feita por este checkpoint. O snapshot efetivo da pausa está preenchido e preservado.


## Unidade final congelada antes do limite

O protótipo de cache terminou **41 checks nativos + 34 do mecanismo + 40 do bootstrap workspace**, com a policy de célula simplificada. Separadamente, o bootstrap de RLS real constrói **86 funções, 57 relações, 125 policies, 12 views e 82 linhas de configuração de `ws_relations`**; seis casos core de SELECT passaram com duas contas equivalentes, outro setor, inativo e ator nulo. As duas provas ainda não estão integradas. Fonte: `cache-prototype-wip-checkpoint-20261030.json` e `real-rls-core-seed-probe.json`.

A revisão de invalidações encontrou dependências a fechar em entries por pedido, ownership auxiliar, máquinas, volumes, order items, `ws_edges`, **`ws_relations`**, `sector_access_control` real e evidência externa. O protótipo não pode ser habilitado antes dessas provas, dos fences de manutenção/configuração e dos ensaios 1k/20k/HTTP/browser. Nenhum cache foi instalado em homologação ou produção.

**Preservação durável:** 48 arquivos de código/provas/metadata foram arquivados, com hashes verificados, em `/Users/gil/.codex/visualizations/2026/10/30/01a18aae-92e5-7a20-9a5e-a13379efa4e3/leoflow-wip-cc50b9b-20261030T1634Z.tar.gz`; SHA-256 `54139fd37d45cbc1ea91baccefbccb38af0026d06a64000c127843e4b61004b4`. O manifest está ao lado. Restaurar **somente em worktree isolado de testes**: `repo/` contém o WIP e `tmp/` os bootstraps capturados. O teste rastreado que ganhou o hook experimental foi restaurado ao HEAD depois de verificar sua cópia no arquivo. Os SQLs de protótipo não fazem parte da publicação.

As contas sintéticas e os journals necessários foram copiados separadamente para backup local restrito: diretório 0700, arquivos 0600, fora do Git. Não contém a antiga credencial admin. Se `/private/tmp` for limpo, consultar `wip-durable-snapshot.json`, restaurar primeiro as fixtures privadas sob as mesmas permissões e renovar cada sessão pelo Auth; não imprimir os arquivos ou persistir JWT.

Leitura de staging às **16:31:46 UTC**: 20 jobs sintéticos concluídos, zero aceitos não terminais e zero leases correntes; três contratos TRUE. As duas crons continuam ativas e o consumidor habilitado, sem nova admissão de ensaio. Nenhuma flag foi alterada para preparar a pausa. A versão pública segue f86; o CI do código cc50 também falhou antes de iniciar por billing, conforme `github-cc50-blocker.json`. O usuário está regularizando a cobrança na aba do GitHub; pagamento concluído ainda não foi confirmado.

**Preflight de catálogo de produção, somente leitura, 16:36:46 UTC:** os RPCs V2 de consulta, helpers/worker durável e settings desta tarefa ainda não existem em produção. A policy `promob_batches_select` continua com a qualificação original MD5 `88325deb16bc7841136b2e5c98b704e4`. A migration do mesmo dia registrada pertence à fila de reposição, não a este rollout. Evidência `production-catalog-prepause.json`. Uma publicação parcial do frontend precisa manter flags novas OFF; disponibilizar os novos caminhos exige o rollout de banco guardado e suas provas, sem copiar o branch inteiro de homologação.

**Continuidade automática, regra atualizada às 16:38:52 UTC:** enquanto a fase for ativa e o saldo confirmado estiver acima de 30%, o heartbeat pode continuar, neste mesmo chat quando livre, a próxima unidade já planejada, rechecando a quota antes de iniciá-la. Na transição para 30% ou menos, preservar o estado, concluir somente a menor unidade segura e tentar a publicação apenas pelos gates aprovados; registrar a impossibilidade externa e pausar se necessário. Durante a pausa, somente leitura de saldo até ficar estritamente acima de 80%. A próxima unidade técnica é integrar o bootstrap real à prova local de coorte/cache e fechar invalidadores; não habilitar o cache nem iniciar carga100 antes dos gates. O hook experimental do teste rastreado foi restaurado; para retomar o protótipo, usar sua cópia congelada em worktree isolado.

## Pausa efetiva por quota — 30/10/2026 às 16:43:17 UTC / 13:43:17 BRT

**Saldo confirmado: 30% restante / 70% utilizado. Desenvolvimento pausado; retomar somente acima de 80%.** A fase persistente foi alterada para `paused_for_weekly_quota`. O heartbeat permanece ativo para ler o saldo; enquanto pausado, não abre trabalho de capacidade. A única atividade ainda em finalização é a entrega já validada, conforme a instrução de publicar antes de pausar.

Às 16:43:54 UTC, a reconciliação somente leitura confirmou novamente **20 jobs sintéticos concluídos, zero aceitos não terminais, zero leases e os três contratos TRUE**. Não houve novas admissões remotas, mudança de flag ou DDL de pausa. Evidência `capacity-test/weekly-quota-pause-staging.json`.

A unidade seguinte parou antes de implementar/testar: worktree `/private/tmp/leoflow-cache-real-rls-proof-20261030`, branch `codex/cache-real-rls-proof-20261030`, base `0e90`. Os 12 arquivos do prefixo `repo/` do arquivo WIP foram restaurados somente ali; main continua com hook limpo. **Zero teste novo, cluster, chamada Supabase ou efeito remoto.** O checkpoint de setup e próximos passos está em `cache-real-core-unit-quota-pause.json` e tem cópia durável ao lado do arquivo WIP. Native41/mecanismo34/workspace40/core-real6 continuam provas separadas.

O usuário confirmou a execução do pagamento no GitHub. O rerun do workflow 41089852535 foi aceito após essa confirmação; ainda não se afirma liberação do runner ou aprovação. O SHA `0e90` ainda não tinha runs às 16:44. A auditoria local confirmou main `f86` ancestral e árvore de merge idêntica ao HEAD, embora a API tenha retornado `mergeable=false`; não foram inventados conflitos nem alterado código para resolver esse retorno. A publicação parcial mantém flags novas OFF e exige todos os gates do SHA exato. Registrar o resultado final da tentativa na política durável, sem mudar o código aprovado apenas para atualizar um status.

Após o pagamento, o primeiro rerun chegou a uma mensagem específica de **orçamento do Actions impedindo novas execuções**, ainda com zero etapas e runner vazio (`github-post-payment-rerun.json`). O usuário autorizou o ajuste desse orçamento e a configuração foi verificada na UI com interrupção ao atingir o limite preservada. O valor financeiro fica somente no estado local restrito, sem copiá-lo para o repositório. Um novo rerun foi solicitado após o ajuste; o checkpoint não antecipa aprovação do runner ou publicação.

**Liberação do runner confirmada às 16:54:44 UTC:** depois do ajuste autorizado do orçamento, o run41089852535/sourcecc50 executou e aprovou o contrato estático (job124194973079); quality iniciou, instalou dependências e aprovou lint, com tipos em execução. Isso remove o bloqueio de admissão observado, mas não aprova o SHA final automaticamente. Finalizar somente a entrega validada com flagsOFF; os checks do SHA final e, após eventual merge, do main continuam obrigatórios. O desenvolvimento de capacidade permanece pausado até saldo>80.

## Finalização da entrega durante a pausa — 31/10/2026

O workflow principal do SHA `da129081615001e52cdbd4b89c2881c50c9759da`, run [41096960847](https://github.com/Gilsantosz/ac-prod/actions/runs/41096960847), terminou com **sucesso**, incluindo suíte unitária, harness, provas de banco isolado, segurança e build de validação. Os erros anteriores de billing são históricos. Isso ainda é um resultado de PR, sem o gate de banco de produção que somente roda após o merge.

O snapshot inicial de `base.sha` do PR não era a ponta corrente de main. A reconciliação correta trouxe `9fbcdc3`/`5fa718b` e, após uma interrupção de relógio da máquina, a nova main `d257bf1069b51a1ece6b1cf6fb3a1573430cc927`. O merge local `eea0610` preserva os fixes concorrentes de CSV e adiciona seus dois checks de banco ao workflow sem remover qualquer etapa desta tarefa. O checkout sujo do usuário foi preservado.

As correções de compatibilidade já validadas para a entrega são:

- `12dc286`: VitePWA usa o caminho absoluto do **mesmo** `src/sw.js` do repositório ao construir smokes com root temporário. Worker original inalterado, SHA-256 `4acfe4d19e3d7565c532f4278d7aab5756c3e3dc70f8efb515308be805896d96`; quatro cenários de equipes passaram.
- `333e5c7`: smoke de metas acompanha o `<th>` acessível sem mudar valores esperados; quatro cenários passaram. Smoke PWA exige worker novo instalado em espera, controller original e zero trocas com a página montada, input/Auth/IndexedDB preservados e versão2 na próxima navegação; cinco cenários passaram, sem forçar `SKIP_WAITING`.
- `cd780c3`: caminhos de capturas de Pessoas usam `tmpdir()`/`join()`; os dois cenários afetados passaram em 1440/390 px. As assertions e o `bypassCSP` legado do describe permaneceram iguais; esse teste não é prova da CSP de produção.
- `0d9093f` (cherry-pick de `2dbf843`): URL do fixture do workflow de encerramento passa a usar o hostname já permitido pela CSP; chave fictícia, todas as requisições Supabase interceptadas e WebSockets fechados. Os seis casos distintos passaram: dois antes da suspensão do host e quatro em reteste restrito aos pendentes. A falha causada pela interrupção de aproximadamente 7h41 foi preservada; não houve execução ininterrupta de seis casos nem alteração de timeout/assertions.

**Gate adicional ainda aberto:** o run [41096960701](https://github.com/Gilsantosz/ac-prod/actions/runs/41096960701) de isolamento de setor executa a suíte de browser completa, com 149 casos. Registrou 15 falhas antes de cancelar no limite original de 25 minutos. Duas são o caminho de Pessoas já corrigido; as demais precisam de conciliação das fixtures/contratos e prova no SHA final. Não remover testes, reduzir assertions, habilitar flags de produção ou aumentar limites para obter verde. O inventário sanitizado de falhas acompanha a evidência de pausa. Se esse gate não passar, a entrega fica concreta no PR292, sem merge/deploy.

A leitura pública de `/build-info.json` durante a finalização em **31/10** continuou retornando `f86e440dc1dd000c90e42613aed2b24c5123114a`. Nenhuma publicação foi executada por esta finalização. Os recursos novos continuam OFF na configuração de produção consultada; não copiar migrations de staging para produção na entrega parcial. A leitura semanal seguinte confirmou **25% restante / 75% utilizado**, mantendo a pausa.

**Retomada após saldo > 80%:** primeiro concluir os gates pendentes da entrega no SHA corrente e comprovar eventual release servido. Depois continuar a unidade de RLS/cache já congelada, com as mesmas restrições e os gates inferiores antes de qualquer carga remota. O objetivo GO100 continua aberto. A política durável registra o SHA efetivamente enviado e o resultado final, evitando criar um commit novo apenas para atualizar o status de checks.


## Retomada autorizada e prioridade de publicação — 31/10/2026

O usuário autorizou continuar apesar do saldo abaixo de30%, informou recarga automática em1% e pediu explicitamente atualizar o GitHub e a Cloudflare. A leitura real confirmou22% restante. A autorização manual substitui a pausa anterior para esta entrega; a política durável e o monitor registram a retomada. A recarga só será considerada efetiva quando confirmada pelo Codex, sem consumo de reset ou contratação por este agente.

O usuário fornecerá depois novas diretrizes de testes. Portanto a unidade atual é **publicar as melhorias já validadas e corrigir os gates necessários dessa publicação**; novos ensaios de capacidade, cache e carga remota ficam aguardando suas diretrizes. O objetivo GO100 permanece aberto.

O segredo de build `GH_TOKEN` foi salvo pelo usuário em31/10 às23:06:36UTC, confirmado pela API como segredo com valor oculto e pela UI como `Value encrypted`. O nome de identificação no GitHub foi alterado pelo usuário; isso não muda a variável consumida pelo wrapper. Nenhuma credencial foi copiada para código/evidência. O build oficial `203ae0b8-4cc1-4d77-a1b1-196d9682d096` foi iniciado para testar o acesso ao gate da main `c61c74af530e6dacbd40e86ef8e0131d98339f48`; resultado ainda pendente nesta revisão. O comando continua `node scripts/deploy-leoflow-gated.mjs`, com flags novas OFF.

A main recebeu também `c61c74a` (imagens em lotes PCP existentes). Reconciliar esse commit antes de enviar a entrega e preservar os arquivos sujos de outros checkouts. O inventário dos15 casos históricos do gate completo está em `sector-browser-gate-failures-da129.json`; ele não transforma falhas em aprovações nem substitui os checks do SHA final.


## Correção dos gates de publicação retomados — 31/10/2026

A main `c61c74a` foi reconciliada no merge `ac8fa7b`, com55 testes de imagens/integração PCP aprovados. O código `1169a20` aplica a política já existente de rotas HTTP também ao Realtime de Pessoas: a coleta deixa de abrir esse socket global, mantendo recuperação periódica e entre abas; a revalidação de perfil a cada30s do Auth não foi alterada. Os30 testes focados passaram, incluindo entrada/saída da coleta e manutenção do fallback. Os16 testes de importação/parsing/retomada também passaram.

Os12 casos de browser históricos reproduzidos passaram após conciliar fixtures com os contratos reais: views `active_traceability_*`, diretório de colaboradores com setor confirmado,45 rotas declaradas,12 etapas do Kanban, progresso PCP acessível e preparação pertencente à sessão. A prévia de30.000 linhas continua usando Worker real, preserva a navegação e não importa para produção. As falhas e os retestes parciais foram preservados; não se afirma uma execução ininterrupta desses12 casos. A divisão de flags no CI mantém todos os149 casos:147 OFF e2 de paginação ON, sem omissões/duplicações. Esses2 casos passaram em1280/390px.

O build de validação passou com flags novas OFF e configuração pública placeholder. Entry774.055 bytes e total inicial1.611.885 bytes permanecem nos orçamentos800.000/1.700.000. Lint alterado, tipos, secretlint e auditoria estática passaram. O build oficial Cloudflare203ae0b8 confirmou autenticação do GH_TOKEN e leu os checks privados; parou nos gates falhos da main antiga, preservando a produção. A evidência estruturada está em `release-publication-resume-validation-20261031.json`.

A publicação continua exigindo os checks da ponta efetivamente enviada ao PR292 e, após merge, do SHA novo de main, mais o build Cloudflare e o mesmo SHA servido no domínio. Não habilitar as features novas nem aplicar o branch de migrations em produção nesta entrega. Após publicar, aguardar as novas diretrizes do usuário para testes de capacidade.


Os checks de359ce8b detectaram uma corrida no teste de edição do operador (salvar antes da consulta assíncrona da empresa) e texto antigo no smoke MES. O teste agora aguarda a empresa; o smoke fornece configuração de regras sintética válida e procura o texto atual. Passaram12 testes de operador/vínculo,455 testes de domínio de Pessoas em36 arquivos e o smoke MES completo em390/1280px. O smoke de rotas terminou aprovado com42 observações e zero escritas de negócio. Os checks remotos do próximo SHA continuam obrigatórios.


## Novas diretrizes de capacidade recebidas em31/10/2026

O usuário definiu100 máquinas autenticadas com consultas simultâneas e10 dessas100 também enviando arquivos;3 enviam PCP de até3.500 peças por lote. O tipo dos arquivos das outras7 máquinas está em esclarecimento (CSV é a hipótese pelo cenário anterior). Mantém-se o ritmo autorizado de1 arquivo novo a cada10 minutos por usuário salvo nova revisão. A execução deve usar apenas o plano atual do Supabase, sem contratar créditos ou infraestrutura paga. Corrigir problemas reais, validar e publicar as correções está autorizado.

Essas diretrizes substituem a espera por orientações registrada acima. A sequência permanece concluir a publicação atual, adaptar o protocolo existente, comprovar os gates inferiores/segurança e então ampliar a carga no capacity-test isolado, sem usar produção para gravações sintéticas. O SHA de main04e7e0c foi conciliado preservando suas melhorias de fixtures e dois shards; a divisão OFF/ON conserva149 casos (80+67+2), sem omissões ou duplicação.107 testes dos11 arquivos de merge passaram; o teste de revisões agora simula mudanças reais e mantém o orçamento de atualização e o bloqueio de duplicações.

O usuário confirmou3 máquinas PCP e7 CSV, mas escolheu outro intervalo de chegada. O intervalo anterior de10 minutos está substituído; o valor novo foi solicitado e ainda é necessário para programar as chegadas. Não iniciar um ensaio misto usando o intervalo anterior por suposição.


O usuário respondeu ao intervalo: “30 min, 1h, ou 20 por dia”. Ficou registrado30 minutos por máquina como cenário mais exigente,1 hora como comparação e20 arquivos/dia por máquina como referência de volume; a política durável e a descrição do PR contêm esse protocolo atualizado.

O SHAe879dcd aprovou o painel MES e os alertas no CI; a falha seguinte era o smoke antigo de PWA que exigia recarga automática de uma página já montada. O smoke agora usa uma versão nova em espera, verifica zero mudanças do controlador e preservação da página aberta, e depois confirma versão nova na navegação, sessão, query e IndexedDB pendente. O teste local passou. O runtime PWA de produção e seu service worker não foram alterados por essa correção. Checks remotos do candidato final continuam obrigatórios.


Os logs do browser e879 mostraram4 casos de troca de setor sem o fixture atual de diretório (`get_operator_employee_candidates_v1`), corrigidos mantendo o setor da requisição e todos os asserts de isolamento. Os4 passaram localmente. O convite Telegram tinha uma corrida: o teste simulava confirmação antes de a ação anterior terminar; a espera foi movida para antes dessa simulação e passou4 vezes em390/1280px. A conciliação também restaurara a expectativa antiga de2 parses na prévia PCP; a asserção voltou a exigir1 análise pertencente à sessão. A prévia real de30.000 linhas passou em19,7s, mantendo navegação, retomada e zero escritas de negócio. Essas correções não alteram o runtime do produto. O check MES/PWA do70f84b9 passou remotamente. O próximo SHA final ainda depende de todos os seus próprios gates.


A main15f53d7 foi conciliada antes do envio final. Foram preservados seus4 shards unitários e checkout/Node da prova de banco, junto com todos os gates de carga/paginação/arquivos duráveis do PR. A partição foi verificada pelo BaseSequencer instalado do Vitest sobre os469 arquivos reais:118+118+118+115, sem omissões ou duplicação (o comando `vitest list` sozinho não aplica a partição). YAML, dependência de quality em todos os shards, auditoria estática, lint alterado e11 testes dos gates passaram. Os8 casos locais do merge passaram em1min. No70f84b9, unitários, gates de carga/banco e auditoria de segurança passaram; build final ainda em execução no momento desta nota. Os gates do novo SHA e a prova pública continuam obrigatórios.

O browser e879 preservou5 falhas finais já corrigidas e2 casos flutuantes: convite390px (espera corrigida) e compartilhamento da imagem de férias390px (passou no retry; não se afirma correção dessa flutuação). Os3 skips já existentes foram mantidos; não houve novo skip. A etapa isolada de paginação não iniciou nessa tentativa porque a etapa OFF falhou; o candidato final deve executá-la.


## Retomada GO100 — 01/11/2026, vínculo do serviço e harness ao cached-v3

Destino real confirmado: `https://leoflow.net`, `Gilsantosz/ac-prod`, Worker `ac-prod2`, Supabase de produção `uozuzdfvnufsjsonswag`. O navegador autenticado foi conferido novamente no setor LSM. Produção serve o merge do PR294 `9e903c6fcd251bc595d9c5174de3296c6c2218b6`; o PR293 já preserva as baixas históricas. As provas publicadas estão nos diretórios de evidência desses dois PRs.

O PR295, branch `codex/leoflow-consultation-cache-20261101`, contém o pacote experimental nativo e o perfil100total/3PCP+7CSV. O mapa compartilhado de cinco RPCs agora liga o serviço de consultas, o harness e o browser de homologação à seleção explícita cached-v3. O padrão permanece paged-v2, preservando DTO2, escopo de setor/conta, revisão e limites. Não existe fallback silencioso em erros. O deploy rejeita artefato com cache habilitado até existir o contrato validado de release do banco.

Validação local do vínculo:44 testes de serviço/tela,71 testes de carga/gates,67 checks canônicos, lint, tipos, auditoria estática, secretlint direcionado e build cached-v3 com configuração placeholder passaram. O build foi feito sobre árvore suja, com HEAD3a04bae; hashes dos inputs e limitações constam em `evidence-20261101-consultation-cache/client-harness-binding.json`. Não é uma publicação nem capacidade remota. A conformidade HTTP simulada comprovou2 leitores/produtores compartilhando suas sessões mais1 observador; o próximo ensaio remoto exige100 leitores distintos e3+7 dentre eles.

Homologação `capacity-test` (`smnsihksrhzbkhcbdjfu`, pai de produção) reconfirmada saudável e sem cache instalado. Às05:56Z,86/86 funções,57/57 relações e51/51 triggers coincidem com o snapshot.20 jobs concluídos,0 não terminais,0 leases,0 contextos. Advisories e logs de segurança/performance foram lidos como baseline; não são uma aprovação genérica de todos os avisos antigos. Nenhuma carga ou alteração remota foi iniciada nesta unidade.

Próximo: concluir CI oficial/security do SHA final do PR295; conferir novamente o catálogo/roles/idle; usar exclusivamente o instalador gerado/guardado para roundtrip instalação+rollback atômico na homologação, depois instalação persistente OFF. O pacote continua fora das migrations de produção. Validar HTTP1/10/25/50/100 antes do misto100/3PCP+7CSV,1800s/3600s e PCP3500. Preservar originais, percentis com todas as falhas, sondas DOM técnicas adicionais e o teto/plano atual. GO100 continua pendente.

## GO100 — 01/11/2026, manutenção particionada e fontes3500

O job de manutenção124764649095 do run41278224203 terminou cancelado no limite configurado de20min, após12 dos21 TRUNCATEs aprovados. A divisão nova conserva o comando local completo com38 checks; no CI há uma base17 e três grupos15, cada um com fixture e rollback próprios. O coletor exige38 checks distintos,21 relações sem omissão/duplicação, mesmo source/hash e todos os clusters encerrados. Os quatro grupos locais passaram,62 observações incluindo repetições, com inputsabae112c388d6aafad1cb84dc4f24fc5517907859556cdfa17f2a9a1cd4efb37. As tentativas com restrição de memória compartilhada e variável fora de escopo no teste foram preservadas; a correção passou antes do envio. Isso não substitui CI oficial do novo SHA.

O controlador independente de chegadas está ligado ao harness:3 PCP criam seus próprios lotes durante a chegada e7 CSV atualizam sete bases previamente preparadas, todos dentre100 leitores. Originais e74 partes por PCP3500 são medidos; o diário guarda recibos e bloqueia novas admissões após falha/ACK incerto, sem retry de escrita. O manifesto exige oráculo final independente.79 testes locais do harness/recibos/coletor passaram. Nenhum desses fluxos novos foi executado remotamente.

O corpus privado `/private/tmp/leoflow-factory-corpus-20261101T0604Z` tem3 originais PCP3500 e7 fontes de bases CSV3500, com uma atualização por máquina para o ensaio30min. Versões CSV subsequentes reduzem faltantes350→300→250→200, preservando as mesmas3.500 identidades e hashes distintos. A preparação das sete bases(24.500 peças) é separada da chegada medida; os3 PCP acrescentariam10.500 peças. O plano local segue bindingRequired=true. O baseline da homologação às06:02Z era1.066.413.203 bytes de banco,18 objetos Storage/4.490.856 bytes e0 jobs não terminais; não houve nova escrita remota.

O checkout `/private/tmp/leoflow-capacity-execution-6cd7adb` está isolado e limpo no SHA6cd7adb para preservar o candidato anterior. O checkout de desenvolvimento continua `/private/tmp/leoflow-production-history-20261101`, branchcodex/leoflow-consultation-cache-20261101, PR295. O pacote SQL gerado permanece idêntico(e93d384a instalação/1fb3670f rollback), fora das migrations de produção. Próximo: CI completo/security do SHA enviado com12 suites nativas+coletor; somente depois roundtrip guardado e instalação OFF no capacity-test. SeguirHTTP1/10/25/50/100, canário3500, seedsCSV/oráculo e misto nominal. O app alvo continua leoflow.net; produção9e903c6 permanece publicada e o cache não foi instalado em nenhum ambiente remoto.

## Estado posterior ao CI54d62ae e à confirmação expirada — 01/11/2026

Os13 workflows do PR295/SHA54d62ae908655b99d613c7342c840f6af0573ed3 passaram. As12 suites nativas e o coletor de manutenção passaram, cobrindo os38 checks distintos e21 relações. A prova consolidada está no diretório durável da conversa em `leoflow-ci-final-54d62ae-and-staging-confirmation.json`.

A tentativa de `leoflow_consultation_cache_v3_capacity_roundtrip_54d62ae` pelo conector Supabase retornou confirmação expirada. Reconciliação às12:36:53Z:0 objetos de cache, nenhuma migration correspondente, resolver originalc030e33ab3223b60e6c187bbdeeee6b8 e0 jobs não terminais. Nada foi aplicado. O usuário confirmou disponibilidade; a renovação e seu resultado estão registrados abaixo. Não trocar de canal para contornar confirmações. Cache permanece ausente em todos os ambientes remotos; produção segue com as correções já publicadas dos PR293/294.

Enquanto isso, foram medidos gates HTTP canônicos somente de leitura, sem imports, no namespace existentecap100-20261030-run1. O marcador de fixture é1383b71f4a5514e252989b5297e505c72f7f2771; o executável/harness é o checkout limpo54d62ae. Os relatórios registram essa distinção.1 leitor+1 observador:12/12 consultas e14/14 polls,0 erros/timeouts, p95/p99813,54ms, integridade PASS.10 leitores+1 observador:120/120 consultas e136/136 polls,0 erros/timeouts, integridade PASS, mas p95 agregado3282,05ms e abertura inicial4633,02ms excedem a meta2s. Demais p95:resumo407,11ms,página671,18ms,faltantes132,41ms. Não avançar25/50/100 canônico a partir dessa falha de latência; validar a correção da abertura antes. A consulta de faltantes desse alvo está vazia, portanto esses números não qualificam faltantes comCSV nem GO100.

Os manifests/relatórios estão em `/private/tmp/leoflow-cache-http-gates-54d62ae`. A pasta contém a chave pública de homologação guardada privadamente; nunca versionar/exibir credenciais. O checkout de execução é `/private/tmp/leoflow-capacity-execution-54d62ae`; manter limpo. Os relatórios foram produzidos antes da correção de montagem do pacote SQL descrita abaixo; mantêm seu vínculo com54d62ae.

O roteiro exige30/60min com chegadas repetidas e também lotes distintos, cache frio/aquecido e browser sob carga. Foram preparados corpora locais35/65min a cada30min:6PCP+14CSV e9PCP+21CSV, respectivamente, incluindo7 seedsCSV de3.500 peças em cada ensaio. Total físico previsto45.500/56.000 peças; nenhuma delas foi gravada remotamente. Oráculos independentes usam Pythoncsv diretamente nos arquivosTSV/CSV, conferem identidades únicas, hashes e avanço dos faltantes350→300→250. Arquivos em `/private/tmp/leoflow-factory-corpus-35m-20261101` e `...65m-20261101`; bindingRequired continua true. Os corpora anteriores de uma chegada ficam preservados para canário, não qualificam repetição sustentada.

Próxima unidade dependente, após os novos checks: roundtrip guardado e instalação OFF;1/10cached com isolamento e revisão, depois25/50/100 se os gates inferiores passarem. Antes de GO100, completar distribuição por lotes e classes representativas, frio/aquecido, canário3500, seedsCSV/oráculo ligado a recibos e ensaios mistos35/65min com browser desktop/390px simultâneo. O candidato atual de cache é conservador e limitado a2 alvos/2 classes; esse recorte não qualifica sozinho distribuição ampla. Continuar corrigindo os problemas comprovados, sem prometer capacidade antes das provas e sem contratar créditos/infraestrutura paga.

## Correção do pacote SQL integral — 01/11/2026,13:02Z

A confirmação manual chegou ao Supabase na renovação de `leoflow_consultation_cache_v3_capacity_roundtrip_54d62ae`. O PostgreSQL rejeitou integralmente o pedido com42601: faltava um terminador entre o resolver capturado e o próximo comando. Reconciliação13:02:50Z: cache ausente, resolver originalc030e33ab3223b60e6c187bbdeeee6b8 e nenhuma migration aplicada. Os arquivos de aprovação antigos54d62ae estão obsoletos e não devem ser reenviados.

O gerador agora termina explicitamente as definições capturadas na instalação e no rollback. Algoritmo, funções, ACL/RLS e contratos de catálogo permanecem iguais. Novos hashes SHA256: instalaçãof371175b3b6c6364117a8ff064bd6ec370a2d9ee42608cc11d3e54964678af21; rollback418e9816a60e67a349310765a094453e91de18c418e524d6d6d3d5f51c4d671c.

A suite nativa guarded passou22/22 em PostgreSQL17.11. Os seis casos de transporte enviam cada pacote inteiro em um único DO/EXECUTE: as três reconstruções antigas falham42601; as três corrigidas atingem os guards originais de57 relações com55000 na fixture parcial. Cada rejeição preserva funções, relações, colunas, constraints, índices, policies e triggers. Papéis34/memberships28 íntegros, cluster encerrado e TCP desativado. Evidência versionada: `docs/performance/evidence-20261101-consultation-cache/whole-wire-regression.json`. Não é uma prova de aplicação remota nem GO100.

Próximo: enviar esta unidade ao PR295; exigir todos os workflows do novo SHA, congelar o pacote corrigido e revalidar catálogo/idle/saldo. Renovar roundtrip no capacity-test pelo conector oficial; o usuário já está disponível para a confirmação. Reconciliar resultado e somente então instalar OFF e seguir os gates inferiores cached. Produção leoflow.net permanece no SHA9e903c6 com as correções publicadas dos PR293/294.

## Roundtrip real e ativação guardada —01/11/2026,13:34Z

O PR295/headbf2f70d passou nos13workflows; checkoutmergea432719f4391aaaca2231b2fb2f4265c69be1637, inputsSHAf4cbe9d445ad50b1f5758c4e14286081e0a003a72b879d7664171328a9d72dd9. As12suites e coletor passaram(38checks distintos,62observações,21relações), clustersencerrados. A primeira confirmação expirou sem execução; a renovação foi aprovada e o roundtrip20261101133010 concluiu. Revalidação86/86funções,57/57relações,51/51triggers originais,0objetosnovos, resolverc030e33 e0jobs pendentes.

InstalaçãoOFF20261101133057 concluída. Catálogo selado/proven=true, paging=true,0entradas. Captura READONLY sob ROLEauthenticated confirmou classes reais reader001/051, operator ativo, somente view_order_consultation e células sintéticas do próprio setor, sem acesso global; próprioalvo visível e estrangeiroinvisível. Configuração de2alvos/2classes preservouOFF; ativação pelo helper guardado passou, com as flagsON somente no capacity-test, limites32entradas/8MiB por alvo e0entradas. Produção leoflow.net permanece9e903c6 ecacheOFF.

O marcador/journal1383b71f4a5514e252989b5297e505c72f7f2771 foi reconfirmado, inclusive hashes do helper/trigger de instrumentação. O harness executabf2f70d e registra essa distinção; estes gates inferiores são diagnósticos, sem certificação integrada do mesmoSHA. Para o ensaio nominal, atualizar oficialmente o contrato3500/source e conferir todosos bindings antes dos imports.

Primeiro diagnóstico1A iniciado,60s,1leitor+1observador,0produtores; limpeza seletiva de derivados comprovou0entradas. Sobreader001,proven/alvo/scope válidos,4lookupsfalse,authority5/generation1. Não inserir novas chegadas; aguardar relatório e evidência do cache antes de autorizar10. Arquivosprivados em /private/tmp/leoflow-cache-http-gates-bf2f70d; execução congelada /private/tmp/leoflow-capacity-execution-bf2f70d. Evidência adicional em staging-runtime-bf2f70d.json. Este complemento documental ainda é WIP; não muda o pacoteSQL validado.

## GatesHTTPcached1/10 e próxima otimização —01/11/2026,13:42Z

1A passou:12/12consultas,14/14polls,0erros/timeouts/drops; p95/p991286,43ms, inicial1232,14ms. Integridade e2negativos antes/depoisPASS. Postcache4entradas atuais/137190bytes,4lookups true sobreader001, scopehasha1bcc3ffc21f69d4e3f37970fd3d2dea,authority5/generation1estáveis.

10A teve120/120consultas e140/140polls,0erros/timeouts/drops/retries/429;10contasdistintas+1observador;4negativosantes+4depois/integridadePASS. FalhaSLO:p95agregado3000,48ms,p993872,92ms;10aberturas2488–4054ms,p95inicial4054,09ms; pollp95935,14ms, budget5135,14ms excede5s. Cachepóssegue4entradasatuais/137190bytes,4lookups true e mesmoscope/authority/generation; não afirmarhit-rateporrequisição. Não avançar25.

Depoisde10s,100leituras tiveram p95522ms/p99659ms;últimos30s60leituras p95491ms. O início domina a falha. PerfSQLREADONLY sobauthenticated/JIToff:proven97,760ms(primeirachamada),actorclass10,380,scope_data60,080,scope57,537,lookupinitial129,071,revisioncached118,585,initialcached121,410. Outroprobe:revisiontable/RLS39,117,targetexists4,134,revisioncanonical31,745,initialcanonical393,849ms. São perfis individuais, não SLOHTTP. A tentativa direta de catálogo como authenticated foi rejeitada42501(intencionalACL); nenhum privilégio foi alterado.

UnidadeLOCALemcurso: builder compartilhado de hotpath, policy comscope integral eminitplan e stampcorrelacionadoINV/RLS; read_v3lookup protegido antesdepré-checagem de revisão(somentemiss); revisionhelperdelegandocanônicoINVmesmostokens. Preservarprotótipo b238historico. Matrices48races/38maintenance/21TRUNCATEs devem consumir a variante efetiva e provar hashes deprosrc/policy entre todasasfixtures, incluindo guarded e gerador; não aceitarCIverde apenas sobreprotótipoantigo. AgentescompartilhamDEV; congelado bf2segue limpo e corresponde ao remotoatual. Nenhuma otimização nova foi aplicada remotamente.

Após local/native/security e novoSHACI completo: upgrade dehomologação atômico usando rollbackcongeladobf2 + novo installOFFcomguards; então repetir captura/config/ativação e frio1/10, ecanário1B. Não substituirdiretamentepoliciesnemreselarcontratoremoto. Logs/advisoriesforam relidos; anotaçãoINFOsemPolicy emcache_contract édenyallintencional. Produção9e903c6/cacheOFF,0novosimports,semcréditos/infraestruturapaga.

## Variante compartilhada após o gargalo de abertura — 01/11/2026

As três otimizações locais estão implementadas no builder compartilhado, preservando o protótipo histórico. O mesmo texto da policy, read_v3 e revision_v3 é usado pelo candidato guardado, instalador e matrizes. A policy mantém o catálogo/escopo integral e usa revisão correlacionada INVOKER/RLS; o hit evita a pré-checagem duplicada e mantém 40001; polling usa metadados canônicos. Os testes conferem os corpos instalados e a policy compilada.

Prova local: guarded 22/22 com seis subchecks de revisão e segurança; 48/48 corridas de late-fill, com a mesma tupla instalada antes/depois da instrumentação declarada. PostgreSQL 17.11, papéis/memberships preservados e clusters encerrados. As árvores eram WIP, portanto essas provas não aprovam um novo SHA no Actions. Evidência: hot-path-local-validation.json. O coletor passa a exigir os 12 artefatos, 40 verificações compiladas e a tupla canônica, rejeitando inclusive todos os artefatos que concordem na mesma policy errada.

Tupla: hot_path 636795c9b8e3470ef14d2d81ffbd456016688abc1e09cdab816db86cf3388090; read MD5 e49dba5cd42840f40678eaf7858bca0e; revision MD5 decdfe0845c97b8a7f99f49b31333783; policy compilada MD5 6d033b1d4461eeb7ceaa15add2362f9c. Instalação fd394d4e9286cf9d81f72c17786e47611f7dab112b02750131a86213cb67acdb; rollback babd32b31ba675e183b15cdb502d416bc5a56a9ec39201347233fae59a729998.

A homologação ainda executa o candidato bf2f70d, ativo somente nos dois alvos/classes já descritos. Não aplicar o novo rollback a esse catálogo: usar o rollback congelado bf2f70d. Próximo: checks locais combinados, commit/push no PR295, novo SHA com todos os workflows aprovados, snapshot imutável e upgrade atômico guardado de homologação. Repetir roundtrip da nova variante e terminar OFF antes de nova captura/configuração/ativação e testes frios 1/10. A proposta adicional sobre serialização do lock permanece apenas análise, sem alteração no algoritmo de locks. Produção leoflow.net continua 9e903c6/cache OFF e nenhum novo arquivo industrial foi admitido.

## Prova auxiliar da mecânica do lock — local, após40aaf35

Sem alterar o código do repositório, uma prova privada observou em pg_locks um publicador com cache vazio e nove waiters. Após a publicação, cada waiter fez o lookup protegido não nulo ainda segurando o lock transacional do alvo, mantendo os demais bloqueados em sequência8→0. Dez conexões técnicas usaram o mesmo ator sintético; não é teste de dez máquinas independentes nem SLO. Os dez DTOs foram iguais ao canônico, uma entrada final, dados de40tabelas intactos, os três fragmentos compilados iguais antes/depois, catálogo instrumentado válido e cluster encerrado. A instrumentação local de canonical/lookup está declarada e não alterou o algoritmo.

Resultado /private/tmp/leoflow-hot-path-cold-lock-proof-20261101/result.json, SHA315fa506c0553c64da728402ed74afde747512475e6e6ed70287ce16d86b9062; snapshot durável leoflow-cache-cold-lock-mechanics-40aaf35-20261101.tar.gz. Esse achado fica preservado para uma próxima correção caso os gates da variante40aaf35 ainda indiquem gargalo; nenhuma quarta otimização foi aplicada. Continuar a unidade já planejada: terminar os13checks40, upgrade guardado e repetir1/10.


## Atualização40aaf35 e primeiro gate frio — 01/11/2026,14:33Z

Os13 workflows oficiais de40aaf35d8f421e54f70bf712a8676e1bb53c666f passaram; o coletor conferiu12artefatos,40verificações compiladas,38casos de manutenção distintos e21relações TRUNCATE. Merge de teste967d29aef9617428abde165504517cbc008257ff, inputmanifest51d8486b450349b13850c8b01537263c8eb37b60cf0ef0f7cfdc121f250d6210.

A falha temporária do conector foi conciliada por leituras do ambiente e desapareceu. A migration leoflow_cache_hot_path_capacity_roundtrip_off_40aaf35, versão20261101142558, executou atomicamente rollbackbf2, install40OFF, rollback40 e install40OFF. Postflight confirmou flagsOFF, catálogo proven, hashes novos,0entradas e0jobs/leases/contextos. Depois, a captura real de classes, configuraçãoOFF e ativação guardada autorizaram somente2alvos/2classes no capacity-test; produção9e903c6/cacheOFF permanece preservada.

1A frio40 passou:12/12consultas,14/14polls,0erros/timeouts/drops/retries/429; p95/p991350,21ms, revisão134,94ms, orçamento de detecção4334,94ms. Integridade e isolamento antes/depoisPASS. Postflight14:31:58Z:4entradas atuais/137190bytes,4lookups true, scopehashf63f68a3f5924a68dbaf957b7f5f0c6c,authority6/generation1. As três funções/policy compiladas correspondem ao pacote40. Executedsource40 e fixturemarker1383 permanecem registrados separadamente; diagnóstico não certifica capacidade integrada.

10A foi preparado com10UUIDs/aliases distintos. Limpeza seletiva guardada14:33:19Z e preflight READONLY de todosos10às14:33:24Z comprovaram0entradas, scope não nulo, alvo elegível e proven verdadeiro sob cada conta. A rodada HTTP de60s,0produtores, foi iniciada uma única vez; aguardar relatório e postflight antes de25. Arquivos em /private/tmp/leoflow-cache-http-gates-40aaf35, execução congelada e limpa /private/tmp/leoflow-capacity-execution-40aaf35. Nenhum novo arquivo industrial nem recurso pago.


## Resultado10A/1B40 e próxima correção local — 01/11/2026,14:39Z

10A terminou14:35Z:10contas autenticadas distintas+observador,120/120consultas,140/140polls,0erros/timeouts/drops/retries/429. Integridade e4negativosantes+4depoisPASS;10postflights sobauthenticated confirmam4entradasatuais/4lookups true, scopef63/authority6/generation1 e contrato40estáveis. A abertura inicial ainda falhou:10aberturas2545–3621ms,p953621,07ms, agregado2912,77ms/p993515,58ms. Summary1421,72ms,page375,28ms,missing1562,14ms passaram; revisão225,19ms e budget4425,19ms passaram. Não avançar25.

1Bfrio separado passou:12/12consultas,14/14polls,p951773,04ms,revisão150,79ms,budget4350,79ms,0erros/timeouts/drops. Integridade e2negativosantes/depoisPASS. Postflight14:38:52Z:reader051/setorB,4entradasatuais/137220bytes e4lookups true, scope11877d1ca1faa3d417d6a9b8543b5314/authority6/generation1. Mesmo40runtime/marker1383, diagnóstico apenas.

Reconciliação14:39:04Z:0jobsnãoterminais/leases/contextos/workerleases,8entradasderivadas,proventrue; banco1085721747bytes. Todas as rodadas encerradas. Produção9e903c6/cacheOFF e0novosimports.

Próxima unidade local: provar liberação do advisory xact lock adquirido em subtransação antes de um lookupRLS de consumidor após publicação, preservando fill/admit/prune exclusivos por alvo. Revisão independente da exceção controlada, parentlock, cancelamento, snapshot, tokens e limites obrigatória; sem locks de sessão, sem GUCmemo, sem retrywrites. O teste mecânico prévio apontou9waiters serializados no lookuphit sob o mutex. Prova independente adicional verificará possível dependência do lookup na própria policy/RLS do cache durante deriva; nenhum hardening foi declarado sem reprodução. Nenhuma nova variante foi aplicada remotamente.


## Correção local da espera e da admissão de segurança — 01/11/2026

O novo read fragment mantém o mutex transacional exclusivo do alvo no preenchimento. Um consumidor que precisou esperar adquire o mutex em subtransação sem DML, desfaz somente essa aquisição mediante exceção interna estritamente identificada e faz o lookup RLS em novo comando sem reter o mutex. Um miss readquire o mesmo mutex externo e conserva scope/admit/prune/fill originais. Não há lock de sessão no algoritmo, nova hierarquia de locks ou memoização de autorização.

A revisão reproduziu dois contraexemplos no candidato40: um membro ativo do setor sem view_order_consultation recebia 42501 na API canônica, mas a RPC cached inicial retornava peça quando a própria policy do cache era alterada para USING(true) ou sua RLS desativada. Proven era falso e scope nulo. Prova privada /private/tmp/leoflow-own-cache-drift-probe-20261101-run2/result.json, SHA247be2003e4c91738214abd0f5f7a5e60f9c1a50d8824d55299797c73a2cf2a9; DDLs revertidos, hashes de negócio preservados, cluster fechado. A primeira tentativa inativa/sem perfil foi corretamente negada pelo workspace e não comprova esse defeito.

A correção exige o scope completo antes do primeiro lookup, independentemente da própria policy, e mantém seu refresh no miss. Native guarded passou22/22, seis subchecks de revisão e dois novos de própria policy/RLS, exigindo42501 nas quatro APIs e na revisão para esse membro e fallback canônico equivalente para leitores autorizados. São alterações sequenciais revertidas; o ensaio exige catálogo congelado, sem afirmar cobertura de DDL arbitrária concorrente do owner.

A prova primitiva passou4/4 em PostgreSQL17.11: rollback da subtransação libera o advisory xact lock nela adquirido e preserva os locks da transação externa. A prova nativa refinada passou12/12: nove PIDs distintos nos nove gates pós-lookup ao mesmo tempo, nenhum mutex do alvo e uma entrada; publicador abortado, miss de outro request, reentrância, timeout55P03, cancelamento57014, erroZC001 de helper inclusive após espera real, revisão antiga40001 e revogação de acesso42501 durante espera. Os40 hashes de negócio permanecem iguais, limites válidos,34 papéis/28 memberships e cluster encerrado. Dez conexões técnicas usam um ator: não é SLO nem capacidade de dez máquinas. Resultado SHA9d02088cfd3945c8e249dbe66d4b7d576a69e10a41eb24bd9cbdbd921c59ec78.

As48 corridas de late-fill também passaram, com os mesmos fragmentos instalados e todos os clusters fechados. Guarded/late-fill foram executados sobre WIP HEAD40 com input bc21f5f0b50903cc1ede6725cb163501d93675944c7e6ce6c163e3de228c995d; cold refinado usa236c9d526ece4500cf9b7b3e96683d4397dadf3b138b69bd5274d414826fac62. A diferença registra o acréscimo do teste durante o trabalho; não aprova uma coleção CI de inputs distintos. O CI do novo SHA limpo deve reunir13 artefatos e41 verificações compiladas, incluindo12 IDs cold-waiters e6+2 subchecks guarded obrigatórios.

Builder SHA4c736322087dc4194beab062485346bd782bd700c4cdb9b0ffe38a1db3d85a85; hot_path225ec4510b3e96b0a2e44b8a886fe39e797cab07632a1d823c96d1facf08ec89; readMD55d2005243beffc8c6d708efa77b51a75; revisãoMD5decdfe0845c97b8a7f99f49b31333783; policyMD56d033b1d4461eeb7ceaa15add2362f9c. Novo install6a7b6fa09e15c3d684ad11359ed64a80240e73f993069221a0c994765dfc5c15; rollback6cebbdc0b6a4bc64b8abd340ac381deb51be87408954cb9edb1d9f7631aa75b9. Gerados, seis testes unitários dos builders/coletores, YAML13 suites, lint e secretlint direcionados passaram.

O remoto continua no candidato40, hot_path636795/readMD5e49d, somente2alvos/2classes de capacity-test; a nova variante local ainda não foi aplicada. Produção9e903c6/cacheOFF. Próximo: commit/push no PR295, todos os workflows do novo SHA e snapshot congelado; upgrade atômico usando rollback congelado40, roundtrip novo e instalaçãoOFF. Só então repetir captura/configuração/ativação e HTTP frio1/10/1B antes de25.


## Encerramento do timeout de maintenance A — 01/11/2026

O CI de8ec8889 terminou12/13workflows aprovados. Configuration e ownership passaram; somente maintenance-truncate-a excedeu20min, conforme anotação oficial. O último checkpoint foi TRUNCATEprivate.ws_ownershipCASCADE às15:08:33.775Z; o collector foi skipped. Não há aprovação integral de13artefatos/41provas nesse SHA.

A divisão nova afeta somente A: A1 preserva as três primeiras relações e A2 as quatro últimas. NativeA1 passou11/11 eA2 12/12, com união exata das sete relações originais, mesmo inputbc003063706c89ba4b01e07e9b1e12430af195f9d02f2bd566b8d010c1081b23 e todos os clusters fechados. Corpos SQL, DTOs, revisão, RLS e rollback não mudaram. Comandos full38/base17/antigoA15/B15/C15 permanecem disponíveis. O coletor exige cinco partes,70observações,38checks distintos e21relações; CI agora14artefatos/13suítes cache/43verificações compiladas. Sete unitários passaram. Evidência em evidence-20261101-consultation-cache/maintenance-a-split. A aprovação completa depende dos14artefatos novos do próximo SHA limpo.

O SQL do produto permanece idêntico ao8ec: hot225ec451/read5d200524/install6a7b6fa0/rollback6cebbdc0. Homologação ainda usa40/e49d, sem upgrade novo; produção leoflow.net foi reconfirmada em9e903c6 e não possui a tabela experimental de cache. Todos os ensaios remotos estão encerrados. Próximo: commit/push, todos os13workflows do novo SHA; então roundtrip guardado e repetição HTTP fria. Prioridade atual: ganho medido, verificações direcionadas e menor consumo de tokens.


## HTTP0ee e correção de planos/escopo — 01/11/2026,16:07Z

Os13workflows oficiais0ee9720 passaram, incluindo14artefatos/43provas compiladas e manutenção70observações/38checks/21relações. A migration `leoflow_cache_cold_waiters_capacity_roundtrip_off_0ee9720`, versão20261101153940, concluiu roundtrip e instalaçãoOFF; postflight confirmou catálogo válido/0entradas/0jobs/leases/contextos. A ativação seguinte restringiu o cache aos mesmos2alvos/2classes sintéticos no capacity-test smnsihksrhzbkhcbdjfu. O marcador da fixture1383b71 e o source0ee continuam distintos.

1A frio passou:12consultas/14polls, p95 inicial1126,52ms e revisão111,56ms, budget4311,56ms,0erros/timeouts/drops/retries/429. 10A concluiu120consultas/140polls com os mesmos zeros e integridade/isolamento válidos; p95 inicial2889,25ms ainda falhou2s, agregado2862,15ms/p992886,87ms, revisão127,02ms/budget4327,02ms passou. Dez postflights confirmam4entradas atuais/4lookups, scopee161b08b371f688d083bb19cc3abc320,authority7/generation1. Rodadas encerradas, não avançar25. Evidência `evidence-20261101-consultation-cache/http-0ee9720`.

A hipótese de Python foi confrontada com o caminho real React/SupabaseRPC/PostgreSQL e perfis SQL de leitura. Não há Python no handler de consulta; inserir Pandas não elimina a consulta nem a espera do banco. O catálogo remoto validado tem137funções/123relações/67policies/229triggers, maior que a fixture local. O novo candidato preserva o SELECT integral do catálogo em wrapperPL/pgSQL para reutilizar planosSPI; remove somente o refresh redundante de before_scope no MISS. O scope inicial é referência de comparação, com scope novo após o mutex e RLS/admit/fill/token atuais; sem memoização de autorização e sem remover verificações.

Provas locais direcionadas: guarded22+6revisão+2deriva,48corridas late-fill e cold12+5novasjanelas passaram; todos os clusters foram fechados. As cinco janelas cobrem perfil/permissão/revisão após escopo inicial e permissão/revisão durante espera. Microteste local combinado: mediana cold262,29→237,44ms e warm46,11→40,03ms; não é ganho HTTP nem capacidade certificada. Revisão independente sem bloqueio estático. Evidência `evidence-20261101-consultation-cache/scope-plan`; árvore local suja parent0ee, CI novo exige14artefatos/43provas com catalog_body_md5 obrigatório.

Tupla nova: hot_path71ae1499f480648400101ed15f5e8228a798c0dd428dd8d2a1b7e34fd0812004; readbbb9f7c3ff2c9c8bc8174e468c366de0; catalogb8117d10b844e7a1b4fb4c4c852c282d; revisiondecdfe0845c97b8a7f99f49b31333783; policy6d033b1d4461eeb7ceaa15add2362f9c. Install272b402dbf2884b3710728fb013ebde19fdefd9f26ca0b913299141583dcff02; rollbackc08db4e9a30cba3659ed7a904167b7a8a12d181dce4e93ec4d6a066bcb6901a9.

Remoto ainda executa0ee/read5d200524/catalogSQL, flagsON somente2alvos/classes. Produção leoflow.net foi conferida somenteleitura:9e903c6fcd251bc595d9c5174de3296c6c2218b6, Workerac-prod2, Supabaseuozuzdfvnufsjsonswag, cache não instalado. Nenhum novo import/recurso pago. Próximo: commit/pushPR295 e13workflows do novoSHA; congelar execução, upgrade atômico usando rollback0ee congelado, roundtrip novo terminandoOFF e então configuração/ativação e repetição1A/10A/1B. Não reutilizar boundproofs anteriores nem avançar25 antes de10frioPASS. Comandos: `node tests/consultation-cache/build-staging-release.mjs --check`; `LEOFLOW_CACHE_PROOF_OUTPUT=/private/tmp/NOVODIR node tests/consultation-cache/run-all.mjs --suite cold-waiters`. Quota36%usado/64%restante; estimativa comunicada3–5horas condicional, sem promessa deGO.


## Diretriz200máquinas/15min e estado real — 01/11/2026,19:55Z

O usuário substituiu o roteiro de capacidade por APENAS200máquinas já logadas navegando, incluindo3PCP e7CSV com um envio simultâneo por máquina; confirmou15minutos. PCP até3500peças. Não executar35/65min nem expandir matrizes como entrega. Manter plano atual sem créditos/infra pagos e publicar melhorias validadas emleoflow.net pelo fluxo oficial. A abertura fria permanece evidência separada; não transformar a falha fria emPASS da meta antiga.

0e729039164b86bed66f8334f97c3355cc2051b8 passou13/13workflows,14artefatos/43provas compiladas,70observações/38checks/21relações e shutdown. Source merge testado6cc28896c9764d9fdc122c0b03707f4dec4143f2; input7d2feb56673ef0ab15356182eb8a1394387c921909da890b2df87f0bcac2c608. Migration leoflow_cache_catalog_plan_capacity_roundtrip_off_0e72903 aplicada com sucesso; SQL635315bytes/b1c9def493c3f100cfce9a09a6c81e691df1cda1e7b38d282f12a4637fe2a9bf. Postflight19:42:14Z:OFF/proven/empty, novo readbbb9/catalogb811PLpgsql e atributos corretos; marker/journal1383,0jobs/leases/contextos. Captura/configuração/ativação guardada emseguida somente2alvos/2classes sintéticos. Produção9e903c6/cacheOFF não alterada.

Canário técnico10A da variante0e72903 concluiu120/120consultas e140polls,0erros/timeouts/drops/retries/429, integridade/isolamento válidos. p95agregado2495,38ms/p992527,41ms ainda falhou2s; não éPASS de abertura fria. Pós10autenticados19:48:31Z confirmou4entradas atuais/4lookups por leitor, scopef8dae9c9427eb57906390b947fc3d6e2/authority8/generation1/proven. É prova de admissão/segurança do caminho de leitura; a nova rodada solicitada mede navegação após login e terá sua própria primeira navegação simultânea, latências e falhas. Arquivos privados /private/tmp/leoflow-cache-http-gates-0e72903/lower-prep.

Novo harness em tests/load/leoflow-factory-browser-200.mjs:200contextos reais isolados, uma sessão Auth por máquina compartilhada com seu upload,201ºobservador técnico,15min e3+7envios somente no início. Navegação real de consulta/paginação,200primeiras ações simultâneas,180ações previstas por máquina, polling nativo preservado. HTTP real somentecapacity-test; dados sintéticos ficam na homologação e a prova pública será no domínioleoflow.net. Um host16GB gera os200contextos; pressão local precisa ser distinguida da capacidade do servidor. Recibos são privados, sem senha/token em relatório/trace/log; nenhum retry de escrita.

Preparação detectou e corrigiu dois problemas antes da carga: o controller PCP independente não registrava a expectativa/rota sintética depois do recibo receiving; e o instrumentador aceitava apenas namespace nominal e volumes1000/5000/10000/20000. A variante adiciona3500 e modo pcp_only limitado ao caminho factory-p1..3, com original/ator/setor/job/hashes/lease preservados. Nesse modo, PCP novo não exige CSV pareado nem infere reposição; CSV7atualiza sete alvos preparados próprios, com fontes/oráculos independentes. Prova PGlite de1000e3500 passou, inclusive ator falso, origem estrangeira/nula e limpeza com drift. O novo harness/fixture ainda exige commit/CI/freeze, upgrade oficial da instrumentação e marker para o novoSHA, roundtrip/reativação do cache com o catálogo novo e seedsCSV verificadas antes da carga. Não marcar200GO nem publicação com essas provas locais.

Estado durável: leoflow-quota-policy.json no diretório da conversa. Snapshot fonte0e72903 incremental6f51d7b60f7438eec66ebc4790bd4f001ffd79cbea4e1f8b993260dfe4e319eb e pending-prepv2ac66123999dd4b531c0838c9bbb1f80b61695604c0775f2e9c5833a55c9c3dc3 preservados. Remote atual0e72903, cacheON2bindings,0novos arquivos nominais. Próxima unidade: concluir commit/CI do perfil200; preparar e aplicar upgrade de instrumentação/cache em homologação,7seeds CSV, autenticar200contextos, executar15min/3+7 e oráculo final; publicar somente o incremento validado e conferir merge/deploy/build-info/UI emleoflow.net. Não retomar o roteiro100/35/65min por automação.


## Correções encontradas na preparação do perfil 200 — 01/11/2026

Fonte9b787a3 passou13workflows,14artefatos/43provas compiladas e collector nativo. A migration oficial `leoflow_factory200_source_instrumentation_cache_off_9b787a3` (20261101201826) instalou o instrumentador3500/pcp_only, marker9b e três permissões CSV restritas, fez roundtrip do cache e terminouOFF; captura/ativação posterior limitou o cache aos mesmos2alvos/2classes. Executor existente2global/1porclasse; sem recursos ou créditos novos. Produção continua9e903c6.

A primeira seedCSV (setup, nenhuma chegada nominal) concluiu3500/3500: batch81b8ac3f-ad7c-4b03-8d6c-4a5a71d53655/jobf9539084-a1a7-4f88-afdc-3a3009e90fca, namespacecap100-20261030-run1-b200/factory-p1-n0101. Seu job estácompleted, sem lease/contexto. A primeira imagem foi arquivada/associada e teve hash confirmado; a gravação B1 retornou400/21000, mensagemDELETE requires a WHERE clause. O cache tinha uma limpeza global incompatível com pg-safeupdate. Gerador parou antes das seis seeds restantes. Não repetir upload, criação ou aceite dessa seed; retomar somenteB1 confirmado como revertido e a segunda imagem, preservando os recibos privados.

O gerador agora explicita os três tipos válidos na limpeza derivada, mantendo a proteção ligada. O teste nativo com pg-safeupdate oficial reproduziu a falha antiga e passou invalidação por autoridade, recurso eTRUNCATE. Upgrade específico altera somente dois corpos de função e compara todo o catálogo semântico antes de selar. Histórico original permanece imutável.

O perfil nativo do executor100peças mediu9127verificações de metadados. A migration20261101210000_durable_context_plan_reuse_v1 troca apenas o invólucroSQL porPLpgsql, preservando integralmente a consulta de seis tabelas/ACL/RLS por chamada. Tempo do executor:5848,049→3557,152ms; verificação3371,858→1063,168ms. São medidas locais, sem inferência de capacidade remota.241checks nativos e248combinados passaram; incluem mudanças de ACL/RLS/policy após chamadas quentes, contexto/lease/token, retomada e rollback idempotente. Journal e único hash dependente do contrato são atualizados atomicamente. Aplicar depois do cache; no rollback, desfazer este suplemento antes do rollback completo do cache ou do executor.

Próxima unidade: novoSHA/CI e snapshot limpo; upgrade específico de cache e suplemento de plano no capacity-test vazio de jobs ativos; retomar a seed aceita, preparar restantes e validar fontes/UIDs/B1 por oráculo independente. Depois200sessões/15min/uma rodada3+7, reconciliação final e publicação seletiva emleoflow.net. Sem resultado200nem publicação deste incremento ainda. Arquivos privados: /private/tmp/leoflow-browser200-fixture-9b787a3/seed-results.actual.json e seed-receipts.private.jsonl. Evidências locais sem credenciais em evidence-20261101-browser200-fixes.

## Falha real de admissão do cenário 200 e correção dirigida — 01/11/2026

Escopo atual exclusivo: 200 sessões Auth independentes no total, 15 minutos de consulta/paginação e uma rodada simultânea com 3 PCP de 3500 peças e 7 CSV independentes. Os 13 workflows de 39475e8367f49d324690b0bf3e1b09d700f7d7d7 passaram. A preparação das sete bases CSV terminou com 24500 originais, duas imagens e B1 por base, verificados por oráculo independente. São reutilizáveis: nenhum envio nominal ocorreu. Jobs aceitos e seus recibos de origem 9b/394 permanecem preservados.

A tentativa real em /private/tmp/leoflow-browser200-39475e8-retry2 autenticou 201 sessões, passou isolamento e baseline, chegou a 56 contextos com peças visíveis e falhou na admissão antes dos 15 minutos e dos dez envios. Não é resultado de capacidade 200. Houve 14 cancelamentos 57014 na lista de lotes, três na revisão e um na composição inicial. Todos os navegadores foram fechados. O relatório original, seu hash e a distribuição por endpoint estão em evidence-20261101-browser200-admission/admission-56-summary.json. Não foi medida pressão do host nessa tentativa; ela não deve ser inferida somente das latências.

Correções anteriores do harness: quatro UUIDs estrangeiros foram resolvidos no manifesto privado, mantendo as assertions found:false; o adaptador do relatório inferior preserva o resultado frio reprovado. O observador sintético get_leoflow_load_integrity_v1 usava comparação quadrática de 24500 identidades. A migration oficial leoflow_browser200_integrity_set_join_39475e8 substituiu essa comparação por dois antijoins tipados, após 16 casos diferenciais e igualdade dos 24 contadores reais. Somente esse observador recebeu timeout de 14s; o papel e as consultas da aplicação mantêm seus limites. Baseline HTTP real passou em 5311,051ms. SQL e provas sem credenciais estão no diretório durável da conversa, leoflow-browser200-observer-fix-39475e8.json e leoflow-browser200-integrity-upgrade-39475e8.sql. Este SQL de instrumentação é exclusivo da homologação e não integra a publicação.

O perfil autenticado isolou o custo da lista de lotes carregada automaticamente junto da composição e rebuscada nas invalidações de fundo. A tela agora mantém o lote atual e carrega os demais somente ao abrir Mostrar outros lotes. Fechar o atalho desativa sua consulta; a tela inicial de lotes mantém a leitura automática. Passaram 23 testes de atalhos, paginação e revisões, incluindo invalidação com o atalho fechado. O polling de revisão nativo de 4,0–4,2s permanece.

O plano de leitura da revisão preparava as três árvores de RLS dos pais, mesmo para um general_lot. O suplemento 20261101230000_consultation_cache_revision_read_plan_v2 altera só a expressão da política de revisão para chamar o helper INVOKER existente consultation_target_exists_v2 no ramo correspondente; este lê o mesmo pai público sujeito a RLS e o mesmo predicado do setor a cada chamada. Mantém o ramo authority, consulta de permissão e seleção/validação do setor. Não usa memoização de autorização. O upgrade e rollback exigem fonte exata do helper, catálogo íntegro, fila drenada, journal, comparação de todo o catálogo permitindo apenas essa expressão e reseal atômico; ambos invalidam o cache derivado. O teste PostgreSQL17 nativo passou 11 cenários diferenciais e seis verificações, incluindo três políticas restritivas adicionais, revogações, idempotência, rollback/reaplicação e rejeição de deriva, com todos os clusters fechados. Ainda requer CI oficial do novo SHA e aplicação medida em capacity-test antes da carga.

O runner grava agora a fase de cada contexto admitido e amostras de memória/carga do host e atraso do event loop também em falha de admissão. Isso distingue pressão do gerador dos limites do backend sem mudar o workload ou os gates.

Próximo: commit/CI/freeze desta correção; aplicar apenas o suplemento na branch smnsihksrhzbkhcbdjfu, medir o mesmo perfil de leitura, vincular o novo SHA às duas scopes e às sete expectativas preservando os jobs originais, congelar um manifesto derivado de factory200.bound.json com as quatro assertions de isolamento mantidas e executar o mesmo cenário. As sete bases e o corpus3500 já existem; não recriar seeds nem repetir jobs aceitos. A produção leoflow.net segue 9e903c6fcd251bc595d9c5174de3296c6c2218b6, sem mutações deste incremento. Publicação continua pendente do resultado medido, rollout seletivo, gates oficiais e prova do merge servido no domínio real.

## Erro real do CSV da Consulta durante o PCP — 02/11/2026

O usuário confirmou que CDV significava CSV do PCP e exigiu PCP, pasta de imagens e arquivo de baixas produtivas da página de consulta em paralelo. O ensaio real triple01, no capacity-test, enviou CSV PCP de 3500 peças, duas imagens e CSV oficial do mesmo lote no mesmo milissegundo, com 162ms de sobreposição das requisições de transferência. Pasta recebida em810ms; PCP terminou em314178ms; CSV/baixas em615834ms. O CSV entrou antes do processamento do PCP e aguardou waiting_pcp sem falhas. O oráculo independente confirmou3500UIDs e fontes originais,3465conclusões até Embalagem,35faltantes/reposições, duas imagens/B1 e metragem física, isolamento e zero produção/leitura de operador ou expedição inferida. Jobs reconciliados e contratos válidos. Batch7716f06c-0247-4e8a-99ad-a112d854598e; jobs PCPabc92db2-4106-47b6-a610-b70a8d840d09, preview6b17bfd7-3e5f-4c27-8bf4-7d35cb8789a3, aplicação2e1597b2-043c-42b9-a3b4-817b5d72b008.

Para reproduzir o momento relatado, triui01 usou a interface real de Consulta e enviou o CSV quando seu PCP já tinha confirmado50/1000peças. O upload de baixas retornouHTTP500, sem criar job de prévia. O PCP e as imagens foram preservados e concluíram. Batch7a96ade0-e21c-4598-bf5a-d8f0452a4cef; job PCP a2723075-9221-4d93-8832-cf980810c090. Não repetir seu PCP nem imagens. O teste anterior não exercitava esse instante: enviava o CSV enquanto o PCP ainda estava emreceiving.

A causa está nos bloqueios incompatíveis do cabeçalho: commit_pcp_import usavaFORUPDATE e queue_external_packaging_preview_v1 usavaFORSHARE. A correção20261102001500_pcp_csv_admission_parent_locks_v1 troca apenas o bloqueio do cabeçalho do PCP porFORNOKEYUPDATE e a referência da admissão porFORKEYSHARE, com nova autorização após adquirir a referência. Os bloqueios de lote/peça do PCP, mutex de prévia, deduplicação, lease/token, políticas, grants e timeout500ms permanecem. A conclusão do CSV continua dependendo do PCP completo e da confirmação explícita do usuário.

O upgrade exige fontes/definições/ACLs exatas, fila/contextos drenados, compara metadados integrais e atualiza somente o after_hash autorizado do journal do commitPCP. Nenhuma das duas funções pertence ao manifesto do cache, e o contrato existente deve permanecer válido. Há rollback exato/idempotente e reaplicação; executar esse rollback antes de remover o executor base. A fixture local passou a usar os grants reais do escritor canônico em vez do EXECUTEPUBLIC implícito da fixture antiga; o guard de produção não foi afrouxado.

Provas locais:241checksPGlite com a correção,241checks nativos e34verificações de concorrência, repetidas no mesmo caminho de conexão do CI com um PostgreSQL17 local próprio. A função antiga reproduziu55P03 sem recibo; após a correção, o recibo levou18,874ms no socket e17,822ms no caminho equivalente ao CI, enquanto o PCP real mantinha um checkpoint em gravação. Exclusão entre escritoresPCP, bloqueio deDELETE, atualização de progresso compatível, duplicata com mesmo recibo, revogação, retomada e rollback/reaplicação passaram. Todos os bancos locais foram fechados. Evidências em evidence-20261102-pcp-csv-concurrency.

71d50825c1f38d552597744dd39880feb7e4b11f concluiu os15workflows oficiais; as mudanças desse SHA em relação a968e4c7 eram somente o clique correto nos testes de atalhos. O novo fix de bloqueios ainda exige commit/push/CI e aplicação oficial na homologação. Os3500+1000originais dos dois ensaios estão preservados; a tentativa de CSV que retornou500 não deixou job aceito. As sete bases do cenário200 continuam intactas e sem chegadas nominais. O runner200 de71 estava em espera; não criar readiness nem iniciar a rodada antiga antes do fix e da repetição pela interface durante PCP ativo.

Próximo: aplicar o fix validado com journal, conferir os hashes b6e49f74a100ee79e17614d60b568de6 (commitPCP) e e7b6016acbf2afeda399131b91212de1 (admissãoCSV) e contratos; repetir a UI no meio de um PCP novo, preservando todos os recibos. Depois executar200sessões/15min/3PCP+7CSV no SHA íntegro com todos os gates atuais. A publicação emleoflow.net continua pendente; o domínio foi reconfirmado em9e903c6fcd251bc595d9c5174de3296c6c2218b6. O rollout funcional de produção precisa incluir executor/paginação e este fix, sem copiar fixtures de homologação. Usar somente o plano atual, sem recursos ou créditos novos.

## Repetição da Consulta e autorização de publicação — 02/11/2026

Aplicação oficial no capacity-test concluída: leoflow_pcp_csv_admission_and_source_ae55e2a. Postflight confirmou os dois hashes esperados, quatro contratos válidos, zero jobs/contextos ativos, duas scopes e sete expectativas vinculadas a ae55e2abc73e9d64893a77fd6d88e65f8bfa3c89. A publicação de produção continua separada dessa instrumentação sintética.

O ensaio triui02 enviou um novo PCP CSV de1000peças e a pasta com duas imagens, e submeteu o CSV de baixas pela tela real de Consulta quando50peças do PCP estavam confirmadas. A admissão antes falhavaHTTP500; agora retornouHTTP200 em164ms e manteve o recibo9632e0e1-05c2-4fb6-98ba-ea4bb3dfa09a. O PCP b8fdfaf0-55f7-478d-b6bb-26caeba6b1fa e as imagens concluíram sem erro. Batch ee3d966b-79a3-44be-8710-6991fbbde79f.

O observador privado da primeira execução omitiu timeoutMs do plano durável e encerrou sua espera após15s; o relatório original foi preservado com passed:false. Não houve erro de HTTP nem falha do job: a prévia continuou em waiting_pcp. O continuador corrigiu apenas a espera, leu o mesmo recibo aceito, abriu a prévia persistida na Consulta e confirmou explicitamente a aplicação pela UI, sem reenviar arquivos nem criar outro PCP/prévia. Aplicação6da5cbb7-fdef-4386-a865-1323d1574dd1 concluída. Todos os contextos dos dois drivers foram fechados.

O oráculo independente confirmou19invariantes:1000originais/UIDs/fontes,990baixas atéEmbalagem,10faltantes e solicitações exatas, duas imagens eB1/0,6m nos itens físicos, isolamento, zero produção/leitura de operador, zero expedição ou peças de reposição automáticas, três jobs reconciliados, zero contextos e quatro contratos válidos. Evidências originais, continuação e oráculos em evidence-20261102-pcp-csv-concurrency/consultation-ui-*.json.

O check novo do GitHub expôs uma diferença entre a ordenação do Node/ICU e a agregação do PostgreSQL/Linux no snapshot sintético do contrato. A captura da fixture agora ordena funções e views pelo próprio banco, como o validador real. Nenhuma função, selo ou regra de produção foi afrouxada. O caminho CI local PostgreSQL17 com locale en_US.UTF-8 passou novamente241checks de banco e34de concorrência; o GitHub do novo SHA deve confirmar o ambiente Linux antes de publicar.

O usuário reiterou: dando certo, atualizar produção com as correções. Prioridade imediata é o rollout funcional seletivo executor/paginação/fix de admissão, com cache v3 desligado até existir seu contrato de produção. Revalidada a produção uozuzdfvnufsjsonswag:18fontes canônicas coincidem com o baseline,37289peças,2435722387bytes de banco, pg_cron disponível, nenhum executor/paginação instalado e nenhum worker de arquivos. O status seal tem somente a reparação restrita já prevista pela migration base; detalhes está válido. Não ativar antes de conferir os guards reais, preparar todas as projeções e passar os gates oficiais. O cenário200/15min/3PCP3500+7CSV permanece pendente; nenhuma chegada nominal ocorreu e as sete bases existentes devem ser reutilizadas.

## Preparação real da produção e validação completa do rollback — 02/11/2026

afc406536687873ab3ab1baac65feafa6941c205 passou o novo job oficial de concorrência em PostgreSQL17/Linux, confirmando a captura ordenada pelo banco. O teste de Consulta sem cache passou em1280px e390px:990baixas persistidas visíveis, visão Lote completo selecionada explicitamente, próxima página carregada, zero erros HTTP/JavaScript. Não é ensaio200.

Instalação atômica oficial em produção concluída como leoflow_file_consultation_release_afc4065, compilando somente as17migrations funcionais já planejadas,20261101210000_durable_context_plan_reuse_v1 e20261102001500_pcp_csv_admission_parent_locks_v1. Manifesto com os19hashes e postflight estão nos arquivos production-functional-install-*.json. Não inclui cache, fixture, perfil, observador ou vínculo sintético. Três contratos reais válidos, hashes PCP b6e49f74a100ee79e17614d60b568de6 e admissão e7b6016acbf2afeda399131b91212de1, zero jobs e workers; flags inicialmenteOFF. A prova INVOKER de workspace devolvefalse sem Auth real; as dependências, views, política e PK coincidem com seus hashes e metadados. Nenhum JWT foi fabricado.

A captura da projeção começou na geração1 com paginaçãoOFF; o backfill de produção está em blocos de250 com timeout8s por chamada, liberando locks entre transações.15250peças foram preparadas até este checkpoint. Conferir a contagem real antes de continuar, sem reiniciar a geração. Ainda preparar fontes CSV oficiais e executar o gate de completude antes de ativar. Não habilitar o cachev3. O frontend público continua9e903c6fcd251bc595d9c5174de3296c6c2218b6 até merge/build/prova de publicação.

O check Deploy de afc expôs um erro na sequência combinada do teste de reversão: o suplemento de ator compara o journal integral anterior, portanto o rollback da admissão mais recente deve ocorrer primeiro. A fixture também removia BEGIN/COMMIT e deixava SET LOCAL search_path da admissão afetar o guard da view de uma migration anterior. A correção é só no teste: reverter admissão antes de contexto/ator e restaurar as três configurações locais ao simular transações separadas. Os guards de rollback da aplicação permanecem intactos. O comando exato do Deploy, com os suplementos de readable lots, readable orders, actor early IF e admissão ativos juntos, passou248checks locais, incluindo restauração byte a byte e preservação de arquivos/recibos/efeitos. Evidência exact-deploy-flags-rollback-validation.json.

No rollback operacional, respeitar a ordem inversa e os contextos de search_path registrados nos snapshots; não concatenar migrations que normalmente encerram transação sem restaurar SET LOCAL. A instalação compilada de produção é guardada e atômica; sua reversão exige drenar jobs aceitos e conferir os journals reais, sem sobrescrever dados industriais.

Próximo: enviar apenas esta correção da fixture/evidências, congelar o novo head e concluir seus gates oficiais; continuar o backfill já iniciado; preparar fontes e ativação funcional com dois workers no plano atual; configurar somente as flags públicas de paginação/fila no trigger main da Cloudflare; merge com SHA esperado, gates do merge e comprovação do commit servido emleoflow.net. O cenário200/15min/3+7 e seu oráculo final continuam pendentes, com as sete bases intactas. A automação de quota permanece pausada; saldo semanal observado50% e faseactive.

## Produção preparada, capacidade suspensa pelo usuário e marcador anônimo — 02/11/2026

PR295 concluído após16workflows aprovados no head5b42092cffeaf908b4267f556c810bdacb9a27de. Merge/main0866d52ebb078e4b358732394ecbf00188c555c8, árvore idêntica ao head testado. Produçãouoz:37289projeções físicas e219linhas dos4CSVs oficiais prontas na geração1; banco2483612819bytes. Ativação oficial leoflow_file_consultation_activate_5b42092 ligou paginação e filaPCP/CSV com2workers internos global2/perclass1. Três contratos válidos;96runs de cada worker sem falhas na primeira leitura. Main Cloudflare usa VITE_CONSULTATION_PAGING_V2=true,VITE_DURABLE_FILE_JOBS_V1=true,VITE_CONSULTATION_CACHE_V3=false e Supabaseuoz. O cachev3 continua fora da produção.

O usuário retirou o cenário200/15min/3PCP+7CSV deste momento e mandou pausar após finalizar a atualização. O runner foi parado durante Auth, antes de abrir os200contextos ou enviar arquivos; último marco registrado75sessões, contagem final exata não afirmada. Recibos nominais inexistentes e0jobs/contextos ativos no capacity-test. Servidor local parado; readiness.actual.json retido como readiness.paused-by-user.json. Preservar corpus e7bases. Não retomar carga automaticamente. Estado e provas duráveis no diretório da conversa, leoflow-browser200-paused-by-user-20261102.json e leoflow-user-pause-publication-checkpoint-20261102.md. Automação permanecePAUSED.

Build Cloudflarebc7e65ed-ca5f-4455-a014-29a0abce6ca5 foi bloqueado pelos checks pendentes do merge, preservando os gates. Depois o job Comprovar release do Supabase do run41371653297 encontrou um problema real do marcador get_public_collection_release:HTTP500/57014 em3495ms como cliente anônimo, embora o mesmo JSON interno estivesse pronto. O marcador percorre a visão protegida das37289etiquetas; a ponte de principal faz a checagem por linha antes do filtro externo. Não aumentar timeout nem forçar ready/flags.

A migration20261102014000_public_release_marker_anonymous_initplan_v1 acrescenta apenas um InitPlan ao probe original. Em chamadas anônimas sem principal nem cabeçalho workspace, o matcher exato rejeita todas as linhas; resolver esse predicado uma vez evita repetir a mesma prova por etiqueta. Chamadas autenticadas, manutenção, serviço, contexto headless e cabeçalhos workspace seguem a mesma visão e os mesmos checks. A prova de fonte/metadados das dependências é fresca por chamada; deriva de matcher/view recai no probe original. Todos os18flags, versões, ready, RLS, ACLs, owner e atributos são preservados. Upgrade exige a fonte exata977b46d7155cd1941102b4563bcebee2 e snapshot; possui rollback exato/idempotente e journal privado.

PostgreSQL17 local passou248checks do executor e41do marcador. As comparações de JSON integral cobrem etiquetas válidas/inválidas, inativas, setores, operador/admin/serviço, revogação, cabeçalho inválido, principal headless com lease válido e cabeçalho malformado, negação de acesso direto anônimo ao helper privado, fallback com deriva de view/matcher, idempotência e rollback. Em5000etiquetas, chamadas ao principal5001→1 e tempo700,684→17,118ms, sob o timeout anônimo original3s. Não há tráfego remoto nesse teste. O CI ganha a mesma prova em serviçoPostgreSQL17 local ao jobquality; evidências em evidence-20261102-public-release-marker. Ainda aplicar a correção guardada em produção, conferir HTTP anônimo e todos os marcadores, concluir os gates do novo SHA e publicar o domínio; só então pausar conforme a instrução mais recente.


## Bloco visual2 — sete referências, fonte local validada — 02/11/2026

Repo Gilsantosz/ac-prod, branch codex/leoflow-reference-block2-20261102, checkout /private/tmp/leoflow-reference-block2-20261102, base main3e937a1df6af0911a84b9aa338266601b86ce9d8. Sete imagens atendidas: conciliação CSV, histórico PCP, Buscar Kanban, novo modal de detalhes autorizado, relatório manual, resumo salvo e baixa manual ativada. Rotas /pcp/historico e /relatorio-producao-manual visíveis; /baixa-manual fora de standby; autorizações e aliases preservados. Galeria/docs/testes em docs/design-block2.

Gates locais concluídos: lint/tipos/build/PWA/orçamento;47componentes reais por Router, navegação das três páginas, negação de acesso, modais10contextos, baixas9E2E e32unit, reports/OCR e exportações com21linhas. PDFcorrigido inclui Realizado/Unidade e instante histórico; quantidades físicas não arredondadas para1casa. Writer register_untraceable_stage_quantity byteigual; só leituras novas selecionadasporlote, concorrência3 e sinalabort. Nenhuma migration ou alteração no Supabase nesta unidade; produção uozuzdfvnufsjsonswag e capacity smnsihksrhzbkhcbdjfu mantidos. Capacidade suspensa pelo usuário. Nenhum recurso pago criado.

Próximo: commit/push desta fonte, PRnovo, checks oficiais do head, merge esperado, gates exatos do main, build MAINCloudflare6f393a53-9081-45ea-ade1-2b225f18c8ea em ac-prod2 e prova dos dois build-info. Não contornar Actions/RLS/contratos/billing. Estado final de SHAs/publicação ficará também no checkpoint durável da conversa.


## Revisão completa dos gates de interface do PR301 — 02/11/2026

Billing regularizado pelo usuário dentro deUS$45 e jobsconfirmados emexecução. Parentfonte64f6a14d27503984fbe842844f4e5d208c1094bf. Osquatroshardsunitários e19dos22workflowsofíciais passaram; navegadores detectaram seletoreslegados das referências anteriores e2falhas reais: retornoàimportação em/pcp/historico mantinhaaba history por default, e statusde relatório sobrepunha summary mobile. Retorno corrigido mantendo tab=import explícito sem remount/perdadeFile; statusmovido parafluxonormal mobile, desktopintacto. AbasKanban receberam identidades estáveis por value para preservar foco; nomeacessível deAmpliar desenho mantido comtextovisualcompacto. NenhumaSQL/RPCwriter/guarda/CI/timeout alterada.

Validaçãofocal final:24unitConsulta,9unitdesenho;3E2EPCPcomacessodireto1600/390;2CSVlegados;1focoabas;2zoomsoriginaiscomPDF;1import390+1report390comgeometria/cliquenativo;5visuaislegados+2extras;1jornadaKanban390;9manualentrysob/ac-prod exatoCI. Harness debaixa tinha2URLs absolutassem prefixo, confirmadas404ereparadaspara relativas;756requests locaisválidos,194backendfulfill,0escapes. Lint/tipos/build/PWA eorçamentoinicial681216/1519281B confirmados. Todosservidores locaisprópriosencerrados. Próximo: enviarfonteconsolidada aoPR301 eexigir22checksdo novoSHA,merge/gatesmain/CloudflareMAIN+2hosts+3workflows publicados. Preservar bundles/checkpointdurável; capacidade/automação continuam suspensas.
