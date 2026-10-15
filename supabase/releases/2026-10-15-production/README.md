# Publicação de melhorias validadas — 15/10/2026

Destino exclusivo: produção `uozuzdfvnufsjsonswag` (`ac-prod`, PostgreSQL 17).
Este diretório contém preparação de publicação; sua criação não aplica SQL.

O inventário somente de leitura de 15/10/2026 às 00:14:56 UTC encontrou quatro das
26 migrações da branch já registradas em produção: `20261013033823`,
`20261013044550`, `20261013053824` e `20261013145537`. Aplicar somente as 22
entradas de [sequence-22.json](sequence-22.json), na ordem numérica. A tabela
legível está em [sequence-22.md](sequence-22.md). Ambos identificam o arquivo
exato a aplicar e seu rollback; o JSON registra os SHA-256 de todas as fontes.

## Derivações restritas de ACL

Somente as migrações `20261014202005_collection_piece_status_point_read` e
`20261014205220_workspace_requested_actor_point` e seus respectivos rollbacks
usam arquivos deste diretório em lugar da fonte canônica. Produção tem ACLs
existentes diferentes das copiadas de staging: o proprietário não tem os
asteriscos explícitos de grant option nos snapshots e a tabela de peças inclui
o privilégio PostgreSQL 17 `MAINTAIN` nos grants existentes. Nenhum privilégio
é concedido, revogado ou normalizado por essa adaptação.

As únicas diferenças são 72 folhas `.acl` em oito literais JSON de contrato.
Funções, envelopes, SQL de leitura, políticas, guardas e todo o texto fora dos
literais permanecem byte a byte iguais. A evidência sanitizada contém somente
identidades e ACLs de catálogo; não contém fatos de clientes nem credenciais.
As duas views privadas novas não existiam em produção e conservam os snapshots
canônicos dos grants explícitos da migração anterior `20261013161500`.

[acl-artifact-manifest.json](acl-artifact-manifest.json) mapeia SHA canônico para
SHA publicado e lista cada caminho JSON alterado com o valor anterior e novo.
O verificador rejeita qualquer diferença adicional, inclusive ordem de ACL,
adulteração do manifesto, corpo de função, política ou comentário SQL:

```sh
python3 supabase/releases/2026-10-15-production/build_acl_artifacts.py --verify
python3 supabase/releases/2026-10-15-production/verify_acl_artifacts.test.py
```

Ambos passaram; o segundo executa sete testes positivos e de adulteração.
As migrações e rollbacks canônicos permanecem intactos. A revisão independente
dos demais contratos não encontrou outra derivação de ACL necessária. O
contrato de detalhes depende dos hashes e ACLs dos helpers de status, que esta
adaptação preserva. O literal de proveniência do Kanban contém ACLs históricas
de staging, mas a primeira aplicação valida privilégios efetivos, owner, RLS,
políticas e opções; não compara aquelas ACLs ao catálogo de produção.

## Aplicação guardada

1. Conferir projeto de destino e ausência de execução concorrente de migração;
   conferir hashes dos arquivos contra `sequence-22.json` e executar o verifier.
2. Aplicar cada entrada separadamente com `apply_migration`, em sua transação,
   parando na primeira guarda ou erro. Os 22 arquivos não contêm controle
   transacional externo nem instrução que exija autocommit. `SET LOCAL` usa a
   transação da ferramenta; não acrescentar `BEGIN` ou `COMMIT`. Registrar o nome,
   a versão runtime devolvida pela ferramenta e o hash efetivamente aplicado.
3. Preservar o histórico existente. A versão canônica `20261013145537` já consta
   em produção; os nomes/runtime antigos de staging não justificam reparo ou
   reaplicação em produção. Os journals privados guardam a fonte e os metadados
   anteriores de cada mudança; nenhuma captura ou fato produtivo é apagado.
4. Conferir, ao terminar, os hashes de RPCs e `audit_collection_immediate_release_v1`,
   o contrato de status e de detalhes, owners/ACL/config dos alvos e a proibição
   de EXECUTE dos papéis de API no core privado de ingresso. Confirmar filas,
   outbox e DLQ por leitura antes de publicar o frontend compatível.

Os snapshots privados completos de catálogo, fontes e metadados anteriores
foram preservados fora deste diretório versionado. Seus SHA-256 são:

- Produção: `b63e527512832f3a7b5de6d9bad411a78a881e5ad4573a7fd054cd84c6d9cae2`.
- Staging: `cd22b80e85c97b2fc24209e3af07de1f61b51fffeab0246b95c985e34ada1ccc`.

As guardas de predecessor devem permanecer ativas. Exemplos de continuidade
já conferidos: produção tem ingresso `c3ba4e59…`, immediate `64bbde38…` e
`ws_guard_write` `0aaec6e7…`, exatamente os esperados pela etapa `163500`.
Essa etapa converte os três casts explícitos de `TG_TABLE_NAME`, produzindo
`e2047827…`, predecessor exigido pela etapa de lineage `20261014163846`.
`sector_can_read`, `ws_requested_sector` e os contratos são atualizados na
ordem prevista; não se deve aplicar uma etapa posterior diretamente ao estado
inicial. Os hashes de funções e views posteriores continuam sendo avaliados
pelas próprias guardas dentro da transação de cada etapa.

## Rollback e ativação

Usar os rollbacks correspondentes na ordem inversa apenas das etapas aplicadas,
sem sobrepor drift detectado. Para lineage, o arquivo correto é
`supabase/changes/rollback_workspace_write_lineage_reuse.sql`; ele confere o
journal protegido `private.ws_write_lineage_rollback_v1` e restaura fonte e
metadados originais. Os dois rollbacks derivados de ACL deste diretório precisam
acompanhar seus dois artefatos de aplicação. Cada rollback pode exigir ausência
de pendências, conforme sua guarda; não apagar recibos ou fatos para satisfazê-la.

A migração `20261013165000` cria o cron `production-refresh-v1` de dois segundos,
mas a configuração de broadcast começa desativada. Nesse estado o RPC informa
`postgres_changes` e o frontend preserva esse fallback. Ativar broadcast por
setor exige uma ação operacional específica com setores reais; não copiar
configuração, usuários, credenciais, endpoints ou escopo sintético de staging.
Estas melhorias não constituem aprovação de capacidade ou SLO de carga.
