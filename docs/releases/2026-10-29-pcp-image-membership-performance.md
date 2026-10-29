# Lookup de imagens PCP: chave armazenada com pré-seleção por hash

Migração aplicada em produção: `20261029153711_pcp_image_membership_stored_hash.sql`, versão registrada no histórico remoto. A aplicação terminou sem timeout. O nome local foi ajustado à versão real; o conteúdo SQL e seu SHA-256 permaneceram iguais.

## Causa observada

Cada imagem exige upload no Storage, INSERT de metadados e, quando há B1 detectado, `set_pcp_image_edges`. O INSERT e a RPC procuram referências em `pcp_import_rows` usando o nome de arquivo extraído de `raw_cells[23]`, com fallback para `normalized_payload.raw_cells[23]`.

No lote geral 15974, essa busca avaliava 3.061 linhas por imagem. A leitura equivalente sob RLS de Gil/LSM consumiu 1.306,633 ms e 32.221 acessos de buffers; a leitura pela view usada na RPC consumiu 352,591 ms e 26.328 acessos. São duas leituras distintas, com condições de cache diferentes. Esses números não medem a duração completa do upload.

Um índice apenas na expressão de normalização foi rejeitado em teste: a expressão não atravessa RLS e a view `security_barrier`, pois as funções usadas não são `LEAKPROOF`. O plano continuou examinando todas as 3.061 linhas.

## Alteração

Uma coluna `image_file_key_hash` armazena `md5` da **mesma expressão completa** de normalização já existente. Um índice B-tree cobre `(batch_id, image_file_key_hash)`. A view mantém seus predicados e opções de segurança, acrescentando somente essa coluna ao final.

A policy de INSERT e a RPC mantêm a comparação original completa e acrescentam a igualdade do hash para pré-seleção. O hash não é identidade nem critério suficiente para autorização: uma colisão ainda precisa passar pela igualdade original. Nenhuma função customizada é marcada `LEAKPROOF`; não são criados RPCs, permissões ou exceções de Storage.

Foi descartado um índice B-tree sobre o nome completo porque uma referência futura com 12 KB poderia interromper uma importação anteriormente aceita. O hash possui 32 caracteres e evita esse limite.

## Evidência

A comparação somente leitura das fórmulas antiga e candidata sobre as **30.236 linhas reais** encontrou zero diferenças, com 16.463 pares distintos de carga/chave. O maior nome normalizado existente tinha 16 bytes. Após a aplicação, as **30.236 linhas** também apresentaram **zero divergências** entre a coluna gerada e a fórmula original. As consultas reproduzíveis estão em `task-evidence/pcp-image-membership-20261029/post-apply-readonly.sql`.

As verificações remotas confirmaram os hashes da RPC `fd35deea9e9b9ff6b74fed0dd20ae59a`, view `66aaabb1fd949e729473f7edf5ae1511` e policy `e467107f4245950964117431b5e50e3c`. A view preservou `security_barrier=true` e `security_invoker=true`.

No lote 15974, com o mesmo contexto Gil/LSM e referência `AFA00035199A.BMP`, as leituras reais após aplicação foram:

| Leitura | Antes: execução / buffers / linhas do índice | Depois: execução / buffers / linhas do índice |
|---|---|---|
| RLS autenticado | 1.306,633 ms / 32.221 / 3.061 | 5,900 ms / 825 / 1 |
| View equivalente à RPC | 352,591 ms / 26.328 / 3.061 | 6,557 ms / 1.051 / 1 |

Ambos os planos posteriores usaram `pcp_import_rows_image_file_key_hash_idx`, sem leituras físicas nem linhas descartadas. O plano da view preserva a verificação de setor e a comparação completa residual. As medições não controlaram o estado do cache e não sustentam uma atribuição causal de todo o ganho de tempo nem um percentual de melhoria do upload completo; o plano confirma a redução estrutural de 3.061 candidatos para um.

As collations da coluna `pcp_piece_images.file_key` e do banco são determinísticas. A migração verifica essa propriedade para evitar que uma collation futura aceite como iguais textos com bytes diferentes.

O teste local com PGlite passou **66 verificações**, incluindo referências Windows, Unicode, aspas, espaços, precedência do fallback, nome de 512 caracteres e inserção futura de nome de alta entropia com 12 KB; atores com e sem permissão, inativos, anônimo, setor incorreto/inativo, carga ausente; RLS, policy restritiva de análise pendente, resultado da RPC, metadados, idempotência e rollback.

Na fixture de 3.061 linhas por carga:

| Leitura | Antes | Depois |
|---|---:|---:|
| RLS: linhas examinadas pelo índice | 3.061 | 1 |
| RLS: buffers compartilhados acessados | 24.612 | 11 |
| View com security barrier: linhas do índice | 3.061 | 1 |
| View com security barrier: buffers | 18.490 | 9 |

O plano novo usa `pcp_import_rows_image_file_key_hash_idx` **e conserva a igualdade original residual**. A fixture complementa a medição real acima e não sustenta promessa de um percentual de redução no tempo total de upload. O índice da fixture ocupou 253.952 bytes; o tamanho real depende da distribuição de chaves.

Execute:

```sh
node supabase/tests/pcp_image_membership_stored_hash.test.mjs
```

## Limites de implantação e rollback

O ledger ocupava 78.487.552 bytes incluindo índices. A coluna gerada exige reescrita da tabela e lock `ACCESS EXCLUSIVE`; não há promessa de implantação sem espera. A migração limita o conjunto a 128 MiB e usa `lock_timeout=1s` e `statement_timeout=5s`. Se não houver orçamento, ela deve abortar atomicamente, sem insistência automática.

As guardas conferem hashes do código anterior/candidato, owner, grants existentes, RLS, configuração da view, tipo e fórmula da coluna e estrutura do índice. Os testes comparam OIDs e ACLs de tabela, view, policy e RPC antes/depois.

A única função persistida que escreve nesse ledger é `commit_pcp_import`, com lista explícita de colunas. Não foram encontrados usos de `pcp_import_rows%ROWTYPE`, `jsonb_populate_record` ou rotinas genéricas de restore compatíveis com esses padrões no catálogo consultado. A inspeção de dependências inclui a view de setor, policies, triggers, índices e o tipo nativo da tabela.

`annual_lot_fingerprints_v1` usa `xmin:ctid` nas referências do ledger. A reescrita física pode invalidar um plano de retenção calculado anteriormente; esse plano deve ser recalculado conforme seu mecanismo de validação. Os dados lógicos de produção permanecem iguais.

O rollback restaura a policy e a RPC anteriores e remove o índice. Ele preserva a coluna gerada e sua projeção aditiva na view para manter OIDs e dependências. A coluna fica sem função nas buscas, com pequeno custo de cálculo em novas escritas; uma remoção completa exige migração de limpeza revisada.

## Concorrência e importação CSV

`set_pcp_image_edges` trava a imagem, não a carga inteira. Ela usa carga + referência + código de barras físico e atribui `edge_meters`, sem somar. O trigger de sincronização retorna imediatamente quando somente `edge_meters/updated_at` muda; B1 não é uma transição de produção. A notificação é enfileirada e emitida assincronamente. Repetir B1 preserva a metragem, mas cria novo registro de auditoria e atualiza o horário.

`commit_pcp_import` continua sequencial: possui lock `FOR UPDATE` da carga, sem parâmetro de offset nem limite servidor de 50 linhas. O bloco de 50 é definido no cliente. O replay usa UPSERT de `(batch_id,row_number)` e ignora peças com `piece_uid` já na mesma carga; finalização e auditoria não são exatamente uma vez. Totais e progresso são recalculados a cada bloco. Esta migração **não otimiza essa RPC**.

Os acumulados de `pg_stat_statements` no diagnóstico eram:

| Operação | Chamadas | Média | Máximo |
|---|---:|---:|---:|
| INSERT de imagem | 8.065 | 509,81 ms | 2.195,04 ms |
| B1 por imagem | 5.587 | 725,31 ms | 2.498,07 ms |
| Commit CSV | 299 | 7.065,85 ms | 49.096,87 ms |
| Criar carga | 9 | 1.386,71 ms | 6.345,63 ms |

Esses acumulados podem conter versões anteriores e não equivalem à latência atual nem a percentis. A consulta de logs de 24 horas não encontrou erros das três operações exatas de imagem/commit filtradas. O snapshot de conexões não mostrou espera de lock ativa; isso não demonstra ausência de contenção histórica.

SHA-256 da migração congelada: `b07ac9f06c79794fee46b0ecc7e85900c2cf2e0c532c9e66f212520af56f5d34`.

SHA-256 do rollback: `866a4e6cb6418474edf21c701134beea78bc114c355d426ce7ca9aaf88ef3cc7`.

