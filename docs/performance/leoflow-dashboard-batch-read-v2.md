# Histórico do painel de produção por lote — protocolo em desenvolvimento

Em 01/11/2026 o app real `https://leoflow.net`, setor LSM, mostrou falha de histórico por SQLSTATE57014/HTTP500 após8037ms. A função instalada permanece `private.dashboard_external_completion_metrics_v1(date,date)`, MD5 do corpo `922d2731ecb1823d871bf0a59d3bb6cf`; wrapper `3120cbcdd9f6b80fdc6869b258b6a95b`. **Nenhum candidato de função foi aplicado.**

O domínio serviu `3c5a87afe2f7690b343bb1f592cf97ba2b1904c8`, build01:19:22Z, deployment Cloudflare `16d3f2a7-ee7c-4ae9-929f-c1068bb956e8`,100% da versão `88b1a87b-e9d7-42f9-9dc9-551832457c8d`. Esse SHA contém a entrega28eb7ff do PR292. A main observada depois avançou a2d6f7d5 por alterações paralelas no PDF de integridade; preservá-las.

## Evidência e limites

- A manutenção normal da tabela de decisões terminou01:42:02Z:57107/57107 páginas visíveis;44196 decisões elegíveis e44196 projeções preservadas. Não houve mudança em funções, papéis, RLS, infraestrutura ou registros de negócio. A interface ainda reproduziu a falha após atualizar.
- Protótipos locais de SQL monolítico reduziram um cenário nativo de5000 peças/2500 apontamentos de4,56s a1,16s, com JSON integral igual. Dois candidatos passaram110 comparações integrais e7 de erros sobre os170 cenários existentes; as13 verificações do motor interrompido original também passaram. São dados sintéticos com fronteiras de Auth da fixture, sem certificação de RLS de produção nem capacidade remota.
- Esses candidatos continuaram falhando no limite remoto de8s. Um único diagnóstico adicional de20s também foi cancelado. Não promovê-los com base no ganho local. A coleção tem23 prefixos distintos,22 estados anteriores e23 posteriores, todos com até7 etapas; o problema não é uma explosão comprovada dessas listas.
- A lista de14 batches autorizados foi obtida pelas mesmas regras de lote/setor da função atual. O SQL original, acrescido somente do predicado de batch, calculou as13644 operações do lote15974 em2683,83ms, com timeout8s. É uma observação pontual, sem prova de percentis ou100 clientes.

## Implementação aditiva e validação local

As APIs v2 de manifesto e de um único batch foram implementadas localmente, conservando a v1. O cálculo por batch deve partir do corpo922d, com o filtro aplicado em `period_batches`; manter imports anteriores do mesmo batch para a deduplicação da primeira conclusão. Um ID físico somente participa do seu batch autorizado, portanto peças/imports e os contadores de cobertura são disjuntos entre partes.

O manifesto deve fornecer IDs autorizados e tokens por batch derivados do ator, papel, permissões, acesso global/células e dos mesmos `scoped_imports`, `scoped_lots` e `scoped_pieces` usados pelo cálculo. Cada parte deve retornar seu token calculado no mesmo snapshot SQL do resultado. Um token diferente invalida toda a montagem, inclusive se uma permissão for revogada e reposta durante a leitura.

Um checksum de fonte deve ser conferido no início e no fim. A proposta usa cabeçalhos MVCC de projeções, evidências, imagens, origem PCP, itens, leituras, eventos manuais e catálogo; IDs elegíveis e timestamps de decisões devem entrar separadamente, pois o trigger atual não atualiza a projeção quando somente `processed_at` muda. Usar os índices existentes para essa leitura e medir seu custo antes de aplicar. Não usar estatísticas assíncronas como revisão autoritativa.

O cliente deve consultar uma parte por vez pela fila existente e conferir ator/setor/cancelamento entre partes. Somente retornar o total após receber todos os IDs esperados e confirmar o checksum final. Erro ou mudança de escopo/fonte não pode virar zero nem resultado parcial completo. Preservar `null` para medidas desconhecidas; transportar a metragem como decimal textual para somar uma vez e evitar perdas de arredondamento. Entradas e grupos não devem ser fundidos entre batches. A ordenação v2 precisa ser explícita: produção usa `en_US.UTF-8`, enquanto fixtures nativas usamC.

Antes de publicação: comparar valores/registros/cobertura de todos os cenários atuais e casos com vários batches, nulls, decimais e revogação; provar rollback/guards e metadados; medir manifesto e partes reais sem aumentar o limite8s; submeter código/evidência aos gates oficiais e publicar no SHA exato. Nenhum novo crédito ou recurso pago do Supabase está autorizado.

A migration/rollback **20261101023749_admin_completion_batch_reads_v2.sql** é gerada de modo reproduzível por `scripts/capacity-test/generate-dashboard-batch-release.mjs`. O contrato público consulta somente catálogos, como invoker, e verifica10 corpos/metadados, cache privado, trigger e índice existente; o gate de release oficial bloqueia o build se divergir. **Ainda não aplicada remotamente.**

A suíte comparativa passou110 JSON completos e7 SQLSTATE, além de170 verificações existentes e13 do motor interrompido. A suíte de instalação/rollback/reapply, drift, anonimato, permissões, fonte e escopo passou58 verificações. Cliente passou40 testes e o browser sintético2, máximo1HTTP ativo, sem gravações.

O ensaio PostgreSQL17 local com2 lotes de3500 peças,3500 apontamentos aprovados,104 manuais não relacionados, imagens/B1 e até7 etapas administrativas passou: v1 14074ms, ciclo completo8949ms, manifestos213/224ms, partes4230/4278ms. JSON integral igual. Conexão independente detectou mudança de timestamp e revogação/restauração de posse; rollback/reapply passou e cluster foi encerrado. Isso não certifica RLS de produção,100 sessões nem percentis HTTP. Logs anteriores com erro de fixture/verificador estão preservados fora da evidênciaPASS. Resultados sanitizados em `evidence-20261101-dashboard-batch-v2/`.

Rollback operacional: primeiro publicar um revert validado do cliente para a consulta v1 pelo fluxo oficial; só então executar o rollback aditivo do banco. O rollback SQL exige os hashes/ACL/configurações esperados e não usaCASCADE, não remove dados nem altera a função v1.

As provas de metas/Excel/recuperação e visão anual passaram em390/1280px. As de setor/revogação/edição e modoTV passaram em390/1280/1920px, temas claro/escuro e todas as páginasTV. As fixtures reutilizam a função real de autorização, respondem com manifesto vazio auditável e abortam as demais chamadas de banco; a CSP permanece a do produto. Resultados sanitizados estão na mesma pasta de evidência.

O CI PostgreSQL17 do PR293, job124730943759, repetiu a prova nativa comPASS: v1 6137ms, ciclo4061ms, cada request100–1965ms. Os demais checks devem ser confirmados para o SHA final após o ajuste das fixtures.

## Estado durável

Fontes, planos, falhas e logs locais estão no diretório privado `leoflow-production-history-20261101` sob a raiz de visualizações deste chat. Os protótipos SQL são experimentais e estão fora de migrations. A prova anterior de RLS/cache está congelada em `leoflow-real-core-cache-proof-20261101T0053Z.tar.gz`, SHA256 `77cca3d8513cca801d084bdeff781af5ed02f5bc709be5ecd9b9e93831dcd829`.

GO100 continua exigindo100 contas distintas,10 produtoras dentre as mesmas100,3PCP de até3500 peças e7CSV; intervalo30min no cenário exigente,1h na comparação e20 arquivos/dia como referência de volume. Não executar carga longa antes dos gates inferiores e de segurança.
