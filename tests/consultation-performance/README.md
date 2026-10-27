# Concorrência e desempenho de consultas e baixas

`node tests/admin-batch-completion/performance-database.mjs` valida equivalência integral da declaração/fingerprint, instalação e reversão, recusa de divergência, pausa entre peças completas e utilização do índice de reposição. Usa PostgreSQL isolado por PGlite.

`LEOFLOW_PERFORMANCE=1 node tests/admin-batch-completion/database.mjs` executa os contratos operacionais existentes após as otimizações, incluindo autorização, qualidade, reposição, retomada e auditoria. O encerramento não fabrica coleta ou OEE.

`concurrency.mjs` usa PostgreSQL 17 real, exclusivamente em `127.0.0.1:54737`, no banco descartável `leoflow_concurrency_disposable`. Requer `LEOFLOW_DISPOSABLE_POSTGRES=1` e `LEOFLOW_POSTGRES_DRIVER` apontando para o `package.json` de uma instalação de `pg` (por exemplo, `npm install --prefix /tmp/leoflow-pg-driver pg@8`). A variável `LEOFLOW_CONCURRENCY_OUTPUT` permite salvar o JSON de resultados. A CI inicia um serviço PostgreSQL descartável e executa este ensaio.

O teste dispara cinco conexões juntas: consulta de 2.716 peças, detalhes de 2.716, importação de 200 em blocos de 50, exclusão de 1.500 e encerramento de 200. Confere contagens, isolamento entre lotes e ausência de leituras produtivas fabricadas. Um segundo cenário mantém o registro do lote bloqueado por uma transação: comprova que outra alteração realmente aguarda esse bloqueio e que a consulta termina antes de liberá-lo.

As funções atuais de importação e exclusão foram capturadas sem alteração e têm o `md5(prosrc)` verificado. Os esquemas e contratos de Auth, concessão de setor, matrícula de propriedade e geração de capas são fixtures explícitas. As capas usam uma função vazia; os tempos locais não representam geração de capas, Storage, gateway, Supabase Auth/Realtime, desempenho do computador do usuário ou capacidade sustentada de produção. Nenhum dado real, credencial ou endereço de banco remoto é usado pelo ensaio.
