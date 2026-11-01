# Provas nativas do cache de consultas do LeoFlow

O produto de destino é `https://leoflow.net`, repositório `Gilsantosz/ac-prod`, Worker `ac-prod2`. Estes scripts exercitam um candidato local; não instalam ou ativam recursos no Supabase. GO100 exige depois os gates HTTP e o ensaio misto do mesmo SHA.

O catálogo contém somente metadados capturados:86 funções,57 relações,125 policies,34 papéis e o grafo de autorização. As funções reais de Auth, views e policies de leitura são restauradas; os registros e claims são sintéticos. O bootstrap usa privilégios temporários somente para criar a fixture e restaura os atributos dos34 papéis, as28 memberships com opções ADMIN/INHERIT/SET e o dono do banco antes de inserir/consultar. A herança efetiva de `authenticated` deve conter somente o próprio papel. Os leitores executam como `authenticator`/`authenticated`; o escritor executa como `postgres` sem SUPERUSER e com BYPASSRLS, conforme o recorte capturado. O observador das corridas usa o transporte da fixture somente para enxergar a espera.

O bootstrap omite24 FKs para dependências externas,1 constraint trigger industrial e os índices que não são de constraints. As provas não certificam escritas industriais ou paridade integral das57 relações nativas. O guard de relações testa dois objetos completos com os mesmos hashes imutáveis usados no preflight real de57 relações/125 policies. Os guards completos são para leitura/validação na homologação real.

O candidato SQL permanece com `enabled=false` e `capture_enabled=false` após a instalação local. Os testes autorizam explicitamente alvos/classes sintéticos e só então ativam a fixture. O arquivo é experimental e fica fora de `supabase/migrations`; sua presença no repositório não autoriza um deploy automático de banco.

| Suite | Critério |
| --- | --- |
| `ownership` |12 casos de posse I/U/D/OLD-NEW,4 respostas,2 atores e recurso independente |
| `configuration` |9 casos I/U/D de controle, grafo e `ws_relations`,4 respostas,2 atores |
| `scaled` |38 verificações com1.000/20.000 peças, composição exata e ator independente |
| `late-fill` |48 corridas:4 respostas×12 mutações; tokens antigos rejeitados e publicação atrasada protegida |
| `maintenance` |38 verificações: manutenção, tentativa de alterar payload,21 TRUNCATEs com rollback, reversão integral e reaplicação OFF |
| `auxiliary` |32 pares canônico/cache: evidência CSV e posse de volume,4 respostas,2 atores, antes/depois |
| `unmapped` |4 mudanças de posse sem mapeamento específico,64 pares de DTOs e invalidação global conservadora |
| `guarded` |22 verificações: pacote SQL inteiro, rejeição sem efeitos e reativação com catálogo previamente selado e manifesto completo dos27 novos helpers/APIs |
| `guards` |81 verificações:27 de funções,36 de relações,18 de triggers, incluindo rollback e índice inválido |

As respostas são comparadas integralmente, exceto o relógio `as_of`. Erros usam SQLSTATE e a mensagem primária; CONTEXT diagnóstico pode diferir entre wrappers. Uma página com revisão obsoleta aborta com40001 e seu INSERT de cache é revertido na mesma transação. Os TRUNCATEs usam savepoints por RPC para comparar erros sem contaminar as chamadas seguintes. O rollback exige o mesmo catálogo semântico instalado e restaura funções, ACL/RLS, views, colunas, constraints, índices e triggers, sem alterar registros de negócio da fixture.

É necessário Node e PostgreSQL17 (`initdb`, `pg_ctl`, `psql`). O modo local cria clusters próprios em `/private/tmp`, só com Unix socket e TCP desativado, e encerra cada um ao terminar. Escolha um diretório de evidência novo e absoluto:

```sh
node tests/consultation-cache/check-catalog.mjs
LEOFLOW_CACHE_PROOF_OUTPUT=/private/tmp/leoflow-cache-proof-run \
  node tests/consultation-cache/run-all.mjs
# Ou uma suite:
LEOFLOW_CACHE_PROOF_OUTPUT=/private/tmp/leoflow-cache-proof-scaled \
  node tests/consultation-cache/run-all.mjs --suite scaled
```

No CI, somente o serviço dedicado local, usuário `hr_test_owner`, banco de controle vazio `postgres` e banco novo `hr_fixture` são aceitos. O runner falha se `hr_fixture` já existir e só remove o banco que criou, sem FORCE. O serviço usa uma senha de fixture conhecida; não recebe segredos Supabase. Os atributos dos papéis são conferidos novamente em cada bootstrap, inclusive quando o serviço reutiliza papéis entre duas fixtures. A simulação local desse caminho não substitui a execução oficial do GitHub Actions.

`inputs.json` registra hashes do código/metadados e do cliente PostgreSQL; `summary.json` distingue HEAD, árvore suja e resultados efetivamente produzidos. Os diretórios de evidência ficam fora dos inputs do repositório. Timings nativos locais não são SLO HTTP nem prova de100 máquinas. O próximo ensaio deve ter100 contas distintas, consultas simultâneas e10 produtoras dentre elas:3 PCP de até3.500 peças e7 CSV;1.800s/3.600s por chegada e20 arquivos/dia como referência, dentro do plano atual do Supabase.

O gerador `build-staging-release.mjs` produz instalação/rollback somente para a homologação, fora das migrations de produção. Ele valida86 funções,57 relações,51 triggers,34 papéis e28 memberships antes; depois exige o resolver1ec06e, os mesmos objetos existentes, o único índice adicional,12 triggers de revisão e27 funções novas com assinatura/defaults/ACL/corpo completos. O selo inicial só é gravado depois dessas pós-condições, com flags OFF. A reativação só aceita o mesmo catálogo semântico do selo anterior; alterações de xmin por manutenção idêntica são permitidas. O helper semântico também tem seu corpo fixado por hash. Uma fixture nativa parcial deve rejeitar o instalador completo; isso não autoriza trocar o manifesto real por um manifesto permissivo.

A correção final de escopo é `complete-scope-fix.sql`, MD5 do corpo `1ec06e5c6b4fb7ff457b07415cd20bc6`; a versão39eef fica como referência histórica. O contraexemplo de sessão do operador mostrou perda de acesso na API canônica e resposta antiga no cache, com catálogo ainda válido e revisão sem mudança. Para posses não mapeadas, a correção avança a autoridade global uma vez por transação, sem varredura do grafo por linha. Os casos conhecidos continuam usando invalidação por recurso. Quatro casos I/U/D/troca de ID passaram,4 respostas×2 atores×antes/depois=64 pares, com tokens antigos rejeitados. Medir o custo dessa invalidação conservadora nos gates HTTP/mistos antes de promover.

O serviço real e o harness compartilham o mapa explícito de cinco RPCs em `src/lib/consultationReadApi.mjs`. O padrão continua `paged-v2`; `VITE_CONSULTATION_CACHE_V3=true` seleciona `cached-v3` nas leituras paginadas, preservando DTO V2, revisão, escopo, limites e erros, sem fallback silencioso. No manifesto de carga, use `consultationApi: "cached-v3"`; misturar RPCs das duas famílias nas consultas/polling é rejeitado. O runner de browser aceita `--consultation-api=cached-v3` e vincula essa escolha ao fingerprint/build contract. As duas sessões DOM são sondas técnicas adicionais, registradas separadamente das100 máquinas do gerador.

O build-info registra as duas flags de consulta. O deploy de produção rejeita qualquer artefato com cache habilitado enquanto o contrato de release do banco e os ensaios integrados não estiverem concluídos. A instalação experimental de homologação permanece fora das migrations automáticas; não ativar a flag no Cloudflare para testar. A prova atual de conformidade usa HTTP simulado local,2 máquinas que leem/enviam e1 observador, e não certifica capacidade remota.

O job nativo de manutenção atingiu o limite de20 minutos no Actions após12 TRUNCATEs aprovados. O comando local completo `--suite maintenance` conserva os38 checks. No CI, `maintenance-base` executa17 observações e cada um dos três grupos `maintenance-truncate-a/b/c` executa15, com fixture e rollback próprios. A soma tem62 observações por repetir preparação/rollback; o coletor exige exatamente os38 checks distintos e as21 relações, sem duplicações/omissões, mesmo source/hash de inputs e todos os clusters encerrados. O limite do job continua20 minutos; nenhum teste foi removido. A coleta local sobre árvore suja é explicitamente marcada e não aprova CI.

As fontes do novo perfil aceitam exatamente3.500 peças por PCP. `leoflow-factory-sources.mjs` gera novas versões CSV para a mesma composição:350,300,250 e200 faltantes, preservando as3.500 identidades e produzindo hashes distintos. As7 bases CSV devem ser preparadas e conferidas antes do ensaio; sua preparação não conta como chegada medida. O controlador independente cria novos lotes PCP durante a chegada e atualiza os7 alvos CSV existentes, sem emparelhar um CSV com cada PCP. Mantém o diário de recibos e interrompe novas admissões após falha/ACK incerto, sem retry de escrita. O manifesto exige100 máquinas,3+7 dentro delas, originais medidos e oráculo final independente obrigatório. Esse controlador ainda não foi executado remotamente.

O pacote completo de instalação/rollback também é analisado pelo PostgreSQL como um único comando `DO → EXECUTE`, reproduzindo o transporte da migration. A regressão reconstrói os dois delimitadores ausentes da versão anterior e exige42601 para instalação, rollback e combinação. As três versões corrigidas precisam atingir os guards completos originais com55000 na fixture parcial, preservando todos os catálogos. Esse teste não substitui o roundtrip na homologação real.

A variante de desempenho é produzida por `build-cache-hot-path.mjs`, que preserva o protótipo histórico b238 e aplica exatamente três fragmentos. A policy valida o catálogo e o escopo integral no initplan e consulta a revisão por chave sob INVOKER/RLS. A leitura de páginas faz primeiro o lookup protegido e mantém a comparação final de revisão; a pré-checagem adicional ocorre somente no miss. A revisão delega à API canônica de metadados. Não há reutilização de decisões de autorização por sessão ou tempo.

Todas as matrizes de dados, as 48 corridas e a manutenção usam esses mesmos fragmentos. Cada instalação confere o corpo real de read/revision, os atributos e a policy compilada. O coletor exige os 12 artefatos nativos, a mesma tupla canônica e 40 verificações compiladas; isso não representa 40 clusters. O caso guarded de 22 verificações inclui seis subchecks de revisão, com linha ausente/stamp zero, perda de permissão e policy restritiva após aquecimento.

Na homologação, a versão bf2f70d passou no roundtrip e foi instalada OFF antes da captura de duas classes reais sintéticas e da ativação guardada. O diagnóstico frio de uma sessão passou; o de dez concluiu 120 consultas e 140 polls sem erros, mas reprovou abertura e orçamento de detecção. Os relatórios preservam esse resultado e a distinção entre o marcador instalado 1383b71 e o harness executado bf2f70d. A nova otimização tem prova local e ainda exige CI do novo SHA, upgrade guardado na homologação e repetição dos gates inferiores. Produção permanece com cache OFF.
