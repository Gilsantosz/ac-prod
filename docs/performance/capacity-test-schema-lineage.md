# Linhagem do schema no capacity-test

O ambiente de ensaio é a branch persistente `capacity-test`, ref `smnsihksrhzbkhcbdjfu`, do projeto `ac-prod`. Seu schema estava em 14/10/2026 e continha dados de ensaios anteriores. Os dados foram preservados. O acesso SQL e o Auth real funcionam mesmo quando `get_project` responde 404; esse 404 não deve ser usado como prova de ausência de acesso ao banco.

A preparação usa `scripts/capacity-test/build-prerequisite-upgrade.mjs`: um fechamento explícito de 64 migrações canônicas, mais três reconciliações restritas à linhagem antiga desta branch. O gerador exige o registro de autoridade do fixture neste ref e não conecta ao banco. O primeiro ensaio executou os 67 blocos numa transação com rollback. Depois, o mesmo SQL, trocando somente o terminador por commit, foi aplicado pelo plugin.

O bundle aplicado tem SHA-256 `c7a5c4af39344dd94dfcf9bff820bf1045a559ae221a5021c3981f258c7763f4`. Cada arquivo e hash também ficou registrado em `private.leoflow_capacity_prerequisites_v1`. Essa tabela privada contém 67 entradas; o histórico padrão do Supabase registra o bundle uma vez. As migrações originais do repositório não foram reescritas, e não se fabricaram 64 entradas no histórico padrão.

Por essa diferença deliberada de linhagem, **não execute `supabase db push` diretamente nesta branch**: ele pode tentar reaplicar pré-requisitos já presentes. Também não use `merge_branch` para transportar a branch inteira à produção, nem `reset_branch` como reparo. As contas, os helpers de observação, os gatilhos restritos ao fixture e os dados de carga pertencem somente à homologação. Uma entrega de produção usa as migrações aditivas revisadas do PR, sobre o histórico real da produção e pelo fluxo oficial de validação.

O plugin atribui a versão no momento da aplicação, que pode diferir do prefixo do arquivo. A rastreabilidade associa nome, versão efetiva e hash do conteúdo; não declara igualdade de versões sem conferência. Em 30/10/2026, os registros confirmados foram:

| Arquivo / conteúdo | Versão efetiva no capacity-test |
| --- | --- |
| Bundle de pré-requisitos | `20261030032448` |
| `20261030024837_leoflow_consultation_paging_v2.sql` | `20261030032556` |
| `20261030033016_consultation_zero_source_projection_v2.sql` | `20261030033606` |
| `20261030024759_durable_file_jobs_v1.sql` | `20261030033812` |
| `20261030034415_durable_worker_principal_dependencies_v1.sql` | `20261030035013` |
| `20261030132926_consultation_parent_reads_v2.sql` | `20261030133036` |
| `20261030035611_durable_job_audit_history_v1.sql` | `20261030133256` |

Os arquivos já aplicados permanecem imutáveis. Correções posteriores usam novos arquivos, guardas dos hashes e metadados anteriores e seus próprios rollbacks. Os rollbacks são ensaiados em transação, preservam originais, recibos e eventos, e exigem drenagem ou parada explícita quando isso for necessário para não sobrescrever trabalho em execução. Desativar um executor não desfaz efeitos industriais confirmados.
