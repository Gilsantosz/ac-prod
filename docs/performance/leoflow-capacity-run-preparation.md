# Preparação da rodada integrada de capacidade

O preparador `tests/load/leoflow-capacity-prepare-run.mjs` cria um corpus pareado, com quotas explícitas e execução sequencial. O código e o oráculo passaram em testes locais; sua instrumentação de staging ainda precisa ser instalada e vinculada ao SHA final antes do uso remoto. A ampliação está suspensa enquanto a consulta de um leitor não cumpre os SLOs sob RLS real.

## Arquivos e população

O perfil nominal confirmado pelo usuário é **um arquivo novo a cada dez minutos por usuário**, com quatro produtores PCP e quatro CSV: `producerPeriodMs=600000` ou `--producer-period-seconds 600`. São quatro PCPs e quatro CSVs novos por intervalo de dez minutos, mantendo 100 leitores, 20 ações humanas/s e aproximadamente 24,4 polls leves de revisão/s. Os parâmetros antigos de um arquivo por minuto pertencem ao planejamento de estresse e aos registros históricos; não representam a taxa nominal confirmada. Cada CSV está vinculado ao batch do PCP correspondente daquela chegada. O contrato real de `create_pcp_import_batch` exige que o arquivo original já esteja no Storage `productive-backups` e pertença ao ator autenticado. O primeiro preparo remoto sem esse upload falhou no guard antes do INSERT; a reconciliação pelo path exato encontrou zero batches, objetos e jobs, e o diário foi preservado.

O modo remoto disponível é um **canário de integração explicitamente limitado a até 60 s, volumes de 1k e quatro pares**, ativado por `--prearchive-original-canary`. Ele transfere e lê de volta o original com verificação SHA-256 durante o preparo, registrando bytes/tempo separadamente, e só então cria batch/job em `receiving`. Não envia partes duráveis/normalizadas nem aceita o trabalho no setup. A rodada mede essas partes, aceitação, consumidor, CSV pareado e imagens. O plano medido não tenta reenviar o objeto já arquivado. `original_archive_measured:false` e as limitações acompanham manifest e relatório; esse canário não comprova o perfil completo de chegada PCP.

Para o ensaio nominal completo de 30/60 minutos, usar `leoflow-capacity-prepare-arrivals.mjs`. Esse preparador escreve somente arquivos e manifest locais, sem Auth/Storage/SQL. O controlador `leoflow-paired-arrival-controller.mjs` executa upload original, criação e begin dentro da ação PCP medida; em seguida, usa a sessão própria do observador para registrar a expectativa antes de enviar partes/aceitar. O CSV já oferecido aguarda somente o recibo de batch/job pelo `arrivalKey` e continua com a sua própria sessão. Tempo de espera, erros, bytes e registro entram na ação desde a chegada original. Falha/ACK incerto não dispara retry de mutação; PCP descartado ou falho libera a espera do CSV com falha explícita. Os contratos passaram em testes locais; a execução nominal remota ainda não foi feita. A tabela abaixo continua sendo planejamento de população/custo. Não há segunda composição canônica preparada só para servir ao CSV.

| Duração | Período por produtor | Arquivos PCP novos | CSVs pareados | Peças originais se cada batch tiver 1k | Peças originais com volumes 1k/5k/10k/20k distribuídos igualmente |
| --- | ---: | ---: | ---: | ---: | ---: |
| 30 min, nominal | 600 s | 12 | 12 | 12.000 | 108.000 |
| 60 min, nominal | 600 s | 24 | 24 | 24.000 | 216.000 |
| 30 min, estresse histórico | 60 s | 120 | 120 | 120.000 | 1.080.000 |
| 60 min, estresse histórico | 60 s | 240 | 240 | 240.000 | 2.160.000 |

São valores de planejamento, sem escrita remota. No perfil nominal, distribuindo igualmente os quatro volumes, os originais PCP somam aproximadamente 25,2 MB em 30 minutos e 50,5 MB em 60 minutos. Duas imagens por PCP acrescentam aproximadamente 9,3 MB e 18,7 MB. Isso exclui bytea/partes duráveis, linhas normalizadas, peças, índices, projeções e evidências. Antes de provisionar essa população, registrar o armazenamento disponível e os limites do branch existente. O preparador bloqueia antes de qualquer mutação quando excede `maxBatches`, `maxPieces`, `maxOriginalBytes` ou `maxImageBytes`; não cria plano ou infraestrutura pagos. O orçamento antigo de um arquivo/minuto continua preservado em `evidence-20261029-100-machines/capacity-test/run-preparation-budget.json`, com a respectiva taxa histórica.

Preparar um corpus versionado e imutável por rodada, ator e chegada. `makeSyntheticFiles` já diferencia lote, pedido, códigos longos e hash por `runTag`, volume e versão. Cada `contextFile` precisa ter SHA-256 verificado pelo manifest; `resources.length` deve cobrir todas as chegadas daquele produtor. Repetir arquivos em ciclo não comprova processamento sustentado e permanece bloqueado no perfil nominal.

Cada rodada recebe subnamespace próprio (`parentFixture-runLabel`) e cada chegada um `arrivalKey` imutável. O observador registra o hash original, os UIDs e o resultado esperado diretamente do corpus de origem, antes de haver peças. O trigger exclusivo da homologação atua somente nos IDs registrados, no `AFTER UPDATE status=processed`, dentro do checkpoint canônico final. Ele verifica contexto privado do consumidor, lease, autor, setor, bytes/hash e SHA da instrumentação, e instala as quatro rotas planejadas e a célula inicial. Não cria produção, leituras de operador ou baixas. Os batches de leitura existentes e o corpus de falhas continuam separados.

O modo `plan` é local. Exemplo de planejamento de 30 minutos em 1k, ainda sujeito a revisão do armazenamento real:

```sh
node tests/load/leoflow-capacity-prepare-run.mjs --mode plan \
  --directory /private/tmp/leoflow-capacity-fixture-20261030 \
  --run-label r30a --duration-seconds 1800 --producer-period-seconds 600 \
  --pairs 4 --volumes 1000 --scenario few_missing \
  --max-batches 12 --max-pieces 12000 --max-image-bytes 16777216
```

Para preparar remotamente o canário, usar `--mode prepare --prearchive-original-canary --duration-seconds 60 --pairs 4 --volumes 1000`, `--output` privado novo, `--public-key-file` apontando ao arquivo seguro, `--source-sha` completo e os batches A/B já canônicos em `--batch-a`/`--batch-b`. Exige `LEOFLOW_CAPACITY_PREPARE_TARGET=smnsihksrhzbkhcbdjfu`, novo login real de cada ator e marcador com o mesmo SHA instalado. Não passar chave ou senha como argumento. O manifest gerado fica em `fixture.json`; o diário privado preserva arquivo/batch/job e fase antes de cada mutação.

Não há retry de upload/criação após ACK incerto. `--resume` só avança entradas comprovadamente em `files_ready`, `original_archived` (upload e readback SHA reconhecidos) ou já registradas; fases com recibo incerto exigem conciliar o path/ID exato e revisar o diário. Não apaga batches/fixtures para tentar novamente. A carga é iniciada por comando separado, após o congelamento e os preflights, usando o mesmo período, número de pares e duração planejados.

O comando abaixo prepara **somente arquivos locais** para o adaptador nominal de 30 minutos/1k. As quotas precisam ser avaliadas antes de qualquer execução remota; não rodar enquanto o perfil inferior de leitura estiver reprovado.

```sh
node tests/load/leoflow-capacity-prepare-arrivals.mjs \
  --directory /private/tmp/leoflow-capacity-fixture-20261030 \
  --output /private/tmp/leoflow-arrivals-SHA-r30a \
  --source-sha SHA_COMPLETO_COM_MARCADOR_INSTALADO --run-label r30a \
  --duration-seconds 1800 --producer-period-seconds 600 --pairs 4 --volumes 1000 \
  --scenario few_missing --max-batches 12 --max-pieces 12000 \
  --max-image-bytes 16777216 --batch-a UUID_A --batch-b UUID_B
```

O mesmo runner `leoflow-100-machines.mjs` identifica `pairedArrival` no manifest e ativa o controlador. O preflight registra o subrun com o SHA vigente e verifica o marcador, isolamento e baseline antes da carga. O journal `arrival-receipts.jsonl`, criado com permissão 0600 e sem sobrescrita, guarda apenas IDs sintéticos, source/run, path/hash e horários. `phase:attempt` é persistida antes do primeiro upload, `batch_created` antes do begin e `receiving` após o begin; depois do registro da expectativa há `registered`. Se o ACK de criação se perder, path/hash permitem conciliação exata; se o begin falhar após uma criação reconhecida, o batch conhecido já está preservado. Há um único prazo máximo por ação desde sua chegada, incluindo a espera CSV e todas as fases PCP. Nenhuma credencial é compartilhada entre produtores ou gravada no journal. `paired_arrival_receipts` preserva esses registros no relatório. Um observador de DOM dinâmico deve aceitar somente recibos `registered` da allowlist de ator/arrival, mesmo run/SHA, e não reaproveitar IDs de outra rodada. O browser do canário pré-arquivado usa IDs imutáveis já no manifest; esse caminho continua separado.

## Oráculo e vínculos a completar

O observador calcula peças, baixas físicas, reposições e preservação da produção independentemente dos contadores do job. A RPC de registro é exclusiva do observador autenticado e recusa autor/batch/setor/namespace/SHA incompatíveis. A baseline exige zero produção e zero leituras de operador. A fila separa `receiving_unaccepted` do backlog aceito e calcula a idade a partir de `accepted_at`. Ao final, `unfinished_jobs=0` também exige que nenhum job preparado tenha ficado em recebimento.

O hash esperado é comparado com os bytes da fonte CSV oficial ativa concluída. A verificação de equivalentes confere a quantidade dentro dos dez UIDs previstos no grupo de origem; uma quantidade igual em outro grupo reprova. A inferência continua lógica, sem declarar identidade física comprovada. As reposições abertas são comparadas com o esperado e as encerradas são contadas separadamente, preservando o histórico. Os UIDs originais, ownership, prefixos de roteiro, associações de imagens e B1 também têm assertions independentes.

Os recibos CSV de preparação e aplicação são medidos e avaliados por fase em `durable_receipt_phases`; o campo compatível guarda o pior recibo daquela ação. A medida informa quando inclui transferência: o cliente HTTP não fornece um relógio exato da persistência integral do corpo CSV enviado na própria RPC, então esse primeiro recibo conserva o tempo de transferência no valor medido.

## Imagens e progresso

O gerador novo produz dois PNGs de 640 × 480: CAD de 4.050 bytes e imagem com 773.603 bytes para exercer transferência representativa. As duas linhas PCP referenciam seus nomes; ambas contêm anotação B1 reconhecida pelo algoritmo real como bordo superior. A análise é calculada no preparo local, antes da carga; ela não mede o custo de decode/worker no browser durante o ensaio.

O produtor medido transfere os arquivos, associa `file_key` normalizado em maiúsculas, lê de volta os bytes privados e compara SHA-256, verifica path/tamanho/owner e persiste a análise pelo RPC oficial `set_pcp_image_edges`. O oráculo independente confere a associação e o resultado B1. A composição essencial e cada imagem são fases próprias; uma falha de imagem reprova o plano. Os testes locais exercem contratos simulados e SQL real em PGlite; a execução Auth/Storage/RPC integrada dessas duas imagens ainda precisa ser feita em staging após o bind final.

`checkpoint_observations` registra job ID, fase, estado, contador, token numérico de execução, `updated_at`/`completed_at` e instante da resposta de cada poll real. `database_clock.calibrations` usa o `server_now` exclusivo da fila sintética para limitar o offset entre os relógios pelo intervalo completo envio–recebimento, sem presumir tráfego simétrico. Uma mudança do relógio local durante a requisição invalida a calibração. Intervalos adjacentes preservam a incerteza do RTT e o drift observado.

`api_checkpoint_visibility` avalia somente a primeira observação de cada mudança de contador/estado/fase e cada conclusão. Polls repetidos e espera inicial não melhoram o p95. O limite superior da latência precisa caber em 5 s, separadamente para progresso, conclusão e transições em cada classe PCP/prévia/aplicação. Sem calibração próxima, timestamp correspondente ou conclusão esperada, o perfil falha. Os raw timestamps são preservados; o relatório explicita a hipótese de ausência de saltos de relógio não observados e que os timestamps de banco precedem o final da transação.

O limite também considera a lacuna desde a última requisição/snapshot ou aceitação durável. Assim, um poll travado por muitos segundos não parece rápido apenas porque o worker gravou um checkpoint mais recente imediatamente antes da resposta. Polls sem mudança servem como âncoras temporais, mas nunca entram no denominador do p95.

Correlacionar esses registros com o instante em que a UI autorizada exibe o mesmo checkpoint/revisão, usando dados de DOM e o mesmo run/host. Guardar somente IDs sintéticos, números e horários; tokens de autenticação e corpos de login permanecem privados. A métrica de API mantém `rendered_progress_proven:false`: o SLO de progresso visível continua dependendo dessa correlação real com o browser.

O pós-processador `tests/load/leoflow-rendered-progress-report.mjs` junta `progress-dom.json`, o relatório da carga e o manifest. Exige mesmo projeto/SHA/run, allowlist exata de PCP4 e cobertura de jobs efetivamente aceitos, sem ignorar admissões incertas ou jobs fora das chegadas. Somente o DOM visível autenticado com latências superiores dentro de 5 s recebe `rendered_progress_proven:true`; `capacity_certified` permanece falso. Exemplo: `node tests/load/leoflow-rendered-progress-report.mjs --dom DIR_BROWSER/progress-dom.json --load REPORT_LOAD.json --manifest FIXTURE/fixture.json --sessions 1 --output DIR_BROWSER/progress-calibrated.json`.

O polling de revisão da consulta visível oferece aproximadamente 24,4 requisições/s adicionais em 100 sessões, além das 20 ações/s. O harness as separa das operações summary/página/faltantes, sem usar as respostas rápidas para diluir percentis. O orçamento intervalo+p95 da RPC limita a detecção de revisão; o SLO de progresso renderizado de até 5 s continua exigindo instrumentação desktop e 390 px durante a mesma rodada. O teste integrado de navegador recebe `run_id`, SHA e caminho do relatório da carga para relacionar as evidências.

Após a correção do backend, repetir uma consulta de cada setor e o diagnóstico 1/10. Só ampliar progressivamente depois dos resultados estáveis. Fixar o SHA de implementação final, os hashes SQL vivos, a versão do corpus e o marcador do observador antes da rodada nominal; os diagnósticos anteriores permanecem imutáveis.

O instalador guarda definição anterior e hashes posteriores do helper/trigger. Após a rodada, o SQL `cleanup-paired-instrumentation-<SHA>.sql` remove somente essa instrumentação se os hashes ainda coincidirem e não houver trabalho registrado ativo. Drift ou job pendente bloqueia a remoção. Batches, peças, rotas, imagens, recibos, diário e expectativas ficam preservados para auditoria. O arquivo é exclusivo da homologação e não é uma migration de produção.

O script `leoflow-capacity-recover-previews.mjs` recupera explicitamente as mesmas quatro prévias do canário que falharam com `55P03`, depois da correção do consumidor aplicada e dos quatro PCPs/imagens concluídos. Não faz novo upload nem recria batch ou prévia. Cada `csv-N` autentica com sua conta e retoma o job original; o roteiro aguarda a prévia, registra o import ID, enfileira a aplicação canônica com a confirmação do lote, registra o apply job ID e aguarda o terminal. O diário reconhece cada fase antes da mutação seguinte. ACK incerto interrompe a execução para conciliação; não há retry automático.

O operador fornece um JSON sanitizado da correção aplicada com `project_ref`, `ready:true`, `source_sha`, `migration_sha256`, versão live e hash do worker observados no preflight de gestão. `environment_sha` registra o SHA do marcador original quando diferente do código de recuperação. O script conserva essa atestação separada da leitura autenticada de ambiente/capabilities; ele não apresenta o JSON fornecido como uma verificação própria do catálogo. O arquivo tem somente metadata, sem chaves ou credenciais. A confirmação `LEOFLOW_CAPACITY_RECOVER_CONFIRM=staging:smnsihksrhzbkhcbdjfu:HASH_SQL_APLICADO` é necessária. Exemplo, somente após `FIX READY`:

```sh
node tests/load/leoflow-capacity-recover-previews.mjs \
  --manifest /private/tmp/leoflow-paired-canary-b76cd6745e8a/fixture.json \
  --original-report /private/tmp/leoflow-paired-canary-b76cd6745e8a/load-report.json \
  --public-key-file /private/tmp/leoflow-capacity-test-credentials.json \
  --backend-proof /private/tmp/leoflow-recovery-applied-proof.json \
  --output /private/tmp/leoflow-preview-recovery/report.json
```

O relatório de recuperação mantém `original_canary_still_failed:true` e o hash dos bytes originais do relatório. Ele confere por oráculo independente a população de 4.000 originais, 3.960 concluídas, 40 faltantes/solicitações abertas, oito imagens e B1, além de ausência de produção fictícia, substitutas físicas e expedição. Os totais de faltantes/imagens são validados pelas constraints independentes de cada fonte registrada, não por contadores dos jobs. Recuperação funcional não transforma a rodada anterior em aprovação de SLO ou de capacidade.
