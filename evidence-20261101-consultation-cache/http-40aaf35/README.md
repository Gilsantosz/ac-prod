# Evidência HTTP do frozen40 — diagnósticos de 1 e 10 leitores

Fonte executada: **40aaf35d8f421e54f70bf712a8676e1bb53c666f**. Fixture marker: **1383b71f4a5514e252989b5297e505c72f7f2771**. São diagnósticos somente de leitura de 60 segundos, PCP 0 / CSV 0; `diagnostic_only=true`, `same_sha_integrated_certification=false` e `capacity_certified=false`. Não são certificação de 100 leitores nem de carga mista sustentada. O diretório contém os relatórios completos originais, incluindo isolamento e integridade, além das provas de preflight/postflight e do snapshot final ocioso.

| Caso | Ações humanas | Polls | p95 humano | Resultado |
| --- | --- | --- | --- | --- |
|1A|12/12|14/14|1.350,21 ms|PASS do perfil inferior |
|10A|120/120|140/140|2.912,77 ms|**FAIL**: abertura inicial p95 3.621,07 ms|
|1B|12/12|14/14|1.773,04 ms|PASS do perfil inferior |

10A teve zero erros/timeouts, mas isso não satisfaz o SLO da abertura inicial. A decomposição aquecida após 10 segundos é um subconjunto arredondado da mesma rodada, não substitui o gate completo. A otimização de lock posterior ao frozen40 não foi medida nestes relatórios.

## Cronologia de CI e aplicação

`summary.json.ci_snapshot_before_upgrade` preserva integralmente o snapshot histórico de CI anterior ao upgrade. Seu `remote_upgrade_executed:false` descreve aquele momento; não afirma ausência de aplicação posterior. A propriedade foi apenas renomeada nesta cópia derivada para remover ambiguidade temporal.

`upgrade-off-result.json` é a prova exata posterior da migration **20261101142558**, observada às **2026-11-01T14:26:23.771554+00:00**, com cache_proven=true e sem jobs/leases/contextos pendentes. Suas flags OFF são o estado pós-upgrade anterior à ativação guardada; não são uma declaração das flags finais da rodada. Os postflights e `lower-end-idle.json` registram os momentos posteriores. O idle final de 14:39:04 UTC registra zero jobs não terminais, leases de jobs, contextos e leases de workers, 8 entradas de cache e proof=true.

Os três relatórios, três postflights, dois preflights, idle e prova de upgrade são cópias bytea byte dos originais verificados. `summary.json` é derivado do companion sanitizado: preserva o conteúdo histórico do CI, adiciona a prova posterior e inclui o isolamento dos relatórios completos. Não altera o arquivo durável original.

Arquivo durável: `leoflow-cache-http-runtime-40aaf35-20261101.tar.gz`, SHA256 **9bdab50f22274d32399a9539f63278d7fe4af1993c4a4134add0f810c37efaef**, 272.055 bytes, 38 arquivos verificados após extração. Seu manifesto de hashes continua em `summary.json.files`; o manifesto deste diretório é `MANIFEST.json`, com `SHA256SUMS` para verificação local.

Nenhum arquivo de contas, sessão, cookie, token, chave, uso financeiro ou probe privado foi copiado. Contagens numéricas de sessões nos relatórios são métricas de carga, não sessões de autenticação salvas. Varreduras de padrões de segredos e de campos sensíveis passaram; o gate secretlint do repositório ainda será executado pelo coordenador. Nenhum SQL foi executado, nenhum dado remoto foi consultado e nenhuma política/runtime foi alterada para gerar este diretório.
