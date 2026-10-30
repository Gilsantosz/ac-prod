# Processamento durável de PCP e relatórios oficiais

Esta entrega acrescenta posse, transferência verificável e recibos aos motores
canônicos existentes. Não certifica capacidade de 100 máquinas sem o ensaio de
homologação. O frontend e o banco instalam com as funcionalidades desabilitadas.

O CSV conserva o significado industrial atual: os itens presentes permanecem
faltantes; apenas o complemento elegível pode ser concluído até Embalagem. A
prévia não aplica baixas nem solicita reposições. Aprovação de reposição,
Expedição, produção de operador, horas e OEE não são inferidos por esta fila.

## Contratos

- `file_processing_capabilities_v1`: contrato 1 e admissão por classe.
- `queue_external_packaging_preview_v1`: recebe até 2 MB de bytes exatos, calcula
  SHA-256 no banco e prepara a prévia com o motor existente. Aguarda um PCP
  completo. A conclusão desta preparação exige uma revisão e confirmação
  posterior; não significa conclusão das peças.
- `queue_external_packaging_v1`: confirma a intenção e devolve recibo transacional
  antes da revalidação pesada. O consumidor chama a confirmação canônica e depois
  a aplicação canônica em transações distintas.
- `begin_pcp_file_job_v1`, `stage_pcp_file_job_part_v1`,
  `accept_pcp_file_job_v1`: transferência de original em partes de até 256 KiB e
  composição normalizada em partes de até 50 linhas. Somente a selagem com
  tamanho, SHA-256, sequência de partes e total de linhas verificados aceita o
  trabalho durável. Blocos reenviados precisam ter o mesmo hash.
- `list_pcp_file_jobs_v1`: descoberta por conta e setor em outro dispositivo, sem
  depender de um job ID guardado localmente. Um lote explícito usa a autorização
  atual desse lote; nenhum original é transferido na listagem.
- `get_file_job_v1`, `stop_file_job_v1`, `resume_file_job_v1`: progresso leve,
  interrupção explícita e retomada limitada a falhas transitórias ou autoridade
  restaurada. Conflitos industriais exigem revisão/nova prévia.
- `get_external_packaging_status_v2`: metadados, histórico e até 100 decisões da
  página. Não produz o vetor completo `selection/source_items`. A revisão do CSV
  carrega os dados completos apenas quando o responsável abre o diálogo. Antes
  do primeiro commit PCP, apenas um trabalho durável ativo com autor, lote e
  setor atuais autoriza o cabeçalho de upload; não expõe decisões, histórico ou
  peças. O botão “Enviar relatório de faltantes” também existe no acompanhamento
  PCP. A preparação aguarda a composição concluída.

O PCP preserva o parser/mapeamento já aprovado e persiste o staging resultante,
junto com o original e sua versão. O consumidor usa `commit_pcp_import`; não há
uma segunda implementação de criação de peças. O original também continua sendo
arquivado no caminho exclusivo de Storage do fluxo existente. Imagens e a análise
B1 mantêm seu pipeline próprio no navegador: um recibo PCP não afirma que imagens
ainda locais foram transferidas. O recibo declara `images_durable=false`.

`pcp_import_chunks` e `pcp_import_manifests` foram inspecionados: seus contratos
exigem caminhos de Storage de normalizados/manifests, e a leitura de 30/10
encontrou zero registros. Não representam a execução durável deste runner atual.
Os novos `private.file_job_parts_v1` armazenam staging transacional e bytes reais;
não inventam caminhos de objetos que não existem. `pcp_import_rows`, decisões,
evidências, reposições e projeções continuam sendo escritas pelos motores atuais.

## Principal, concorrência e cutover

O consumidor SQL não armazena nem fabrica JWT/refresh tokens. Um contexto privado
por transação aponta para `job_id` e token crescente; o autor e o setor vêm do
registro persistido. As dependências de autorização e auditoria auditadas passam
a consultar esse principal apenas durante o contexto privado válido. Fora dele,
o resultado é o `auth.uid()` normal. A função `auth.uid()` não é alterada.

A ponte é condicionada a hashes das definições reais e ao proprietário postgres;
as definições originais e hashes posteriores ficam no journal privado. RLS, ACLs
existentes e as decisões de papel/permissões/setor permanecem ativas. Cada
checkpoint relê perfil, atividade, setor e autoridade. O contexto e o consumidor
não são executáveis por anon, authenticated ou service_role. Os seis objetos
privados de fila, partes, contexto, configuração e journals precisam conservar
proprietário postgres, RLS sem políticas e ausência de grants aos três papéis.
Qualquer deriva desse limite invalida o contexto: um browser não consegue
adotar o autor/setor de um job mesmo diante de um grant acidental de INSERT.

A ponte altera exatamente 20 definições auditadas. O contrato vigente das
leituras rápidas de coleta recebe apenas os hashes correspondentes e quatro
novas dependências internas; envelopes, políticas e grants não são reescritos.
O baseline real já apresentava o validador de status falso por três seals de
corpo antigos: `ws_candidate_sectors` e duas views de ownership/peças. A migration
aceita apenas essas três transições de hash conhecidas, exigindo toda a metadata
idêntica, registra o snapshot histórico completo e exige os validadores reais de
status e detalhes verdadeiros antes e depois da ponte. Qualquer outra deriva
interrompe a instalação. A reparação não altera corpo de view ou permissões.

Sair da conta ou trocar de setor encerra o acompanhamento desse browser e
invalida respostas antigas na interface. Um job já autorizado continua com o
autor persistido, sem renovar sessões ou perpetuar JWTs. Revogar a atividade ou
permissão desse autor interrompe novas mutações no próximo checkpoint.

Claims concorrentes usam `FOR UPDATE SKIP LOCKED`, lease e token. Slots de advisory
lock limitam globalmente e por classe, começando com dois globais e um por classe.
São parâmetros conservadores de admissão/execução, não limites funcionais do
produto e não evidência de capacidade. O checkpoint e seus efeitos estão na mesma
transação; uma queda antes do commit desfaz ambos. Uma queda depois do commit é
reconciliada pelo mesmo recibo. Workers antigos não conseguem publicar com token
expirado ou diferente.

A chave de confirmação inclui setor, classe, lote, hash, mapeamento, parser e
fingerprint da composição. Confirmações iguais de prévias/usuários diferentes
reutilizam o mesmo trabalho e registram a segunda confirmação em auditoria.
Relatórios diferentes do mesmo lote não ganham precedência pelo relógio do PC:
um conflito exige decisão explícita. A ordem aceita é identificada pela sequência
servidora do recibo.

Os mutadores legados PCP/CSV verificam posse da fila. Um trabalho parcialmente
iniciado pelo navegador não é migrado para o novo PCP: drene-o pelo fluxo anterior.
Falha/conflito durável continua bloqueando retomada cega pelo runner legado até a
intervenção autorizada. Encerrar o navegador interrompe apenas o acompanhamento;
antes da selagem PCP a transferência continua incompleta e requer o mesmo hash.

## Instalação e ativação

1. Execute os gates do repositório, regressões SQL isoladas e ensaios reais de
   homologação. Corrija a ligação entre Workers Builds e gates antes de publicar.
   O bloqueio atual de GitHub Actions por billing não é um gate aprovado.
2. Aplique a migration incremental pelo fluxo oficial. A ativação fica fechada.
3. Verifique os hashes reais, grants, RLS e ausência de contextos persistentes.
   Publique frontend compatível mantendo `VITE_DURABLE_FILE_JOBS_V1=false`.
4. Em homologação comparável, ative o consumidor e as classes desejadas com a
   função privada abaixo; confirme o cron real, execute dados sintéticos e a
   matriz 1/10/25/50/100/150/200. O custo/plano não é alterado pelo código.
5. Somente após os resultados aceitos publique a flag do frontend como true e
   ative produção pelo mesmo procedimento verificado.

```sql
-- Apenas operação interna postgres, após os gates e validação de homologação.
SELECT private.configure_file_job_executor_v1(true,true,true,2,1);
SELECT jobname,schedule,active,command
FROM cron.job WHERE jobname LIKE 'leoflow-file-jobs-v1-%';
```

O cron executa `SET statement_timeout='25s'; SELECT
private.process_file_job_v1();` a cada segundo por lane. O orçamento é armado
antes do SELECT: um `SET` na definição da função não substitui o orçamento da
requisição. A configuração altera flags e agendamento na mesma transação e não
contrata um novo serviço. A versão de pg_cron e a execução subminuto precisam ser
confirmadas no ambiente escolhido; PGlite não mede cron, gateway, rede ou pool.

## Operação, falhas e recuperação

Receipts distinguem recebendo, na fila, validando, aguardando PCP, processando,
concluído, conflito, interrompido e falha que exige revisão. O arquivo vigente só
muda após o fechamento canônico. Uma aplicação parcial nunca é anunciada como
arquivo integral concluído.

Falhas de lock/deadlock/statement timeout têm backoff exponencial com jitter e
até cinco falhas consecutivas. Avanço confirmado reinicia o orçamento consecutivo.
`query_canceled` é capturado explicitamente porque `WHEN OTHERS` não o captura.
Falha de autorização para novas mutações interrompe em ponto seguro; conflito de
composição não é repetido automaticamente. Erros persistidos são sanitizados e
não carregam CSV, nomes de clientes ou credenciais.

```sql
-- Diagnóstico operacional agregado, sem bytes ou payloads industriais.
SELECT kind,state,count(*) jobs,min(created_at) oldest,max(updated_at) latest,
       sum(total) declared,sum(processed) processed
FROM private.file_jobs_v1 GROUP BY kind,state ORDER BY kind,state;
SELECT id,kind,state,phase,processed,total,execution_token,lease_until,
       attempts,consecutive_failures,last_error_code,next_attempt_at
FROM private.file_jobs_v1 WHERE state NOT IN('completed','stopped')
ORDER BY accepted_sequence LIMIT 100;
```

Em caso de erro visual após recibo confirmado, atualize o acompanhamento. Não
reenvie criação, confirmação ou baixa para resolver um refresh. Para retomar uma
falha transitória esgotada, o responsável original usa a ação explícita de
retomada, com autorização atual; a RPC revalida recurso e progresso e audita a
tentativa. Para conflito, gere/revise outra prévia. Para excluir lote, use o fluxo
oficial: o consumidor revalida e trava o registro atual antes de mutar, não recria
um lote ausente, e seus arquivos/recibos privados continuam disponíveis à auditoria.

## Recuo sem perda

```sql
-- Fechar admissão e continuar os trabalhos já aceitos.
SELECT private.configure_file_job_executor_v1(false,false,true,2,1);
-- Após drenar, ou para pausa operacional explícita de novos checkpoints:
SELECT private.configure_file_job_executor_v1(false,false,false,2,1);
```

Checkpoint em execução termina de forma transacional; desabilitar não estorna
baixas. Reverta a flag do frontend se necessário. Não apague filas, partes,
originais, decisões, ledger, outbox ou journal. O recuo padrão mantém a ponte de
posse e os endpoints compatíveis para acompanhar os recibos preservados.
Restaurar funções originais pelo journal requer todos os trabalhos drenados ou
interrompidos explicitamente e hashes posteriores ainda idênticos. Se alguma
definição/ACL/proprietário tiver mudado, pare a restauração e reconcilie a mudança;
não sobreponha uma migration posterior.

O arquivo `supabase/rollbacks/20261030024759_durable_file_jobs_v1.sql` implementa
essa restauração: verifica definição, proprietário, ACL e demais metadados,
desagenda o consumidor e preserva todas as tabelas/bytes/recibos. Um trabalho
recebendo, pendente, conflitante ou falho impede a restauração sem intervenção
explícita. O rollback restaura também o snapshot histórico integral do contrato de coleta.
Isso inclui seu estado anterior conhecido de status inválido; não mascara essa
condição preexistente. O rollback é testado isoladamente e não foi executado em
produção.

## Limites da evidência

`node tests/durable-file-jobs/database.mjs` executa funções canônicas capturadas em
PostgreSQL PGlite isolado com dados sintéticos. Os limites de Auth, enrollment de
ownership e geração de capas são seams explícitas do fixture; Storage remoto,
cron real, pool, gateway, custos e capacidade sustentada não são medidos por esse
teste. Os testes de frontend verificam transferência, recibos, retomada e a
preservação do fluxo legado. As definições reais dos validadores e leitores de
coleta são exercitadas antes/depois da ponte, com comparação integral dos
payloads e negativas de setor. A aceitação das 100 máquinas depende do harness de
homologação e de ensaios autenticados independentes de 30 e 60 minutos.
