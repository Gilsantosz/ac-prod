# Alertas MES: autorização e contexto do pedido
Validação de 20/10/2026, no repositório ac-prod. Nenhum registro de produção foi alterado pelos testes ou probes.

## Causa verificada
A policy SELECT permissiva de `public.alert_logs` chamava `has_permission`, `current_profile_has_global_cell_access` e `profile_can_access_cell(cell)` por linha. O último helper repetia a leitura da autorização de setor e do header de workspace. A página solicita lista, resumo e facetas; o sino global também consulta os alertas. A tabela tinha 2.003 alertas, e o role authenticated tinha timeout de 8 s. Sob o usuário Embalagem (quality_manager), setor LSM, consultas isoladas já consumiam vários segundos.

A otimização mantém as duas policies restritivas e a view `sector_workspace.alert_logs`. As permissões constantes passam por initplans. Quando o controle de setores está ativo, o teste por célula usa as mesmas chaves normalizadas produzidas por `sector_readable_cell_keys()`, uma vez por statement. O ramo legado continua chamando o helper original.

## Probes reais, somente leitura
Todos os probes usaram transação `BEGIN READ ONLY`, `statement_timeout='6s'`, JWT GUC do perfil autorizado, header de workspace LSM e `ROLLBACK`. Não se usou service_role para medir a visibilidade do operador. EXPLAIN ANALYZE foi executado sequencialmente; estes valores são observações pontuais, não um teste de capacidade sustentada.

| Operação real | Antes (ms) | Depois (ms) |
| --- | ---: | ---: |
| Lista de 40 pendentes, ordenada por data/id | 5.584,255 | 139,878 |
| Resumo sem filtros | 3.632,311 | 122,539 |
| Contagem de pendentes | 3.497,793 | 85,767 |

Após a migração de política `20261020154729`, o conjunto continua com **2.003 alertas, 1.235 pendentes**. O MD5 da concatenação de IDs em ordem é `cc8495a5d89248d25afe33e9a6fa88b8`, igual antes/depois. Nenhum alerta foi removido ou reclassificado.

Guardas verificados antes/depois:
- viewdef pretty=true: `6197aea59a3ad1a86110b5e202a4ca20`;
- workspace_selected_read: `090ba57504c5a6b89709f3727b1f6b8e`;
- sector_read_boundary: `0ae70326c9530e08b519cc8d68758d25`;
- profile_can_access_cell(text): `f7e1e107a40fad798ff3e3146f362c93`;
- sector_can_read_cell(text): `8d8a9f67c2ddafbc1f3e8b808fee4a79`;
- sector_readable_cell_keys(): `e98dda5503530b4ea809d17d86933f73`;
- current_profile_authorized_cells(): `6a79840a966c5cd53b8610f9bc740f54`.

A tentativa de substituir membership por IN de todos os IDs foi rejeitada: há 468.660 ownerships históricos de alertas para 2.003 linhas atuais. O plano materializava IDs demais e atingia 6 s. Esses registros históricos não foram limpos.

## Contexto do child lot
A nova lista continua SECURITY INVOKER e mantém o ACL existente. O filtro opcional `client_lot_id` exige UUID válido e child lot autorizado; UUID vazio, inválido, inexistente ou de outro setor retorna vazio/negação. O vínculo aceita lot_id/client_lot_id exato ou IDs de peças autorizadas pertencentes ao child lot. IDs e piece_count são projetados na resposta, sem mudar o alerta original. O resumo já usa a lista e recebe os contadores projetados. A mensagem original permanece para identificação da condição geral.

No caso real do pedido 146390/lote geral 15921, o child lot `34969825-4589-4e66-8f1f-b44251579c12` tem 94 peças visíveis. Sua coluna general_lot_code é NULL; o código 15921 vem de `pcp_import_batch_id -> public.promob_import_batches`. A resposta contextual pendente contém um alerta stuck_pieces_group, com as **duas peças 10093116 e 10094237**. As outras 92 não entram no contador do alerta.

O SELECT contextual inicial materializava 11.590 peças antes de restringir as 94 e levou 2.973,265 ms. A consulta final usa ramo UUID separado e LATERAL parametrizado por lot_id (OFFSET 0 preserva o filtro antes da materialização), passando a 803,630 ms. A medição de 803,630 ms foi do SELECT candidato sob RLS real. Depois da aplicação da migração contextual 20261020155346 pelo agente principal, a RPC real levou 757,496 ms para lista contextual e 775,014 ms para resumo. O resumo retornou complete=true, um grupo, piece_count=2. A lista global de 40 pendentes levou 114,555 ms; o conjunto global continua com 2.003 IDs, 1.235 pendentes e o mesmo hash. O ACL permanece {postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}, owner postgres, SECURITY INVOKER, STABLE e search_path intactos. Nenhuma linha de alert_logs tem context_scoped; a propriedade existe apenas na resposta projetada.

## Regressões reproduzíveis
Executar a partir da raiz do repositório, com dependências instaladas:
```sh
node tests/alerts/read-scope-initplan.test.mjs
node tests/alerts/client-lot-context.test.mjs
```

- Política: 45 checks, 14 cenários: admin/quality_manager, um/ambos setores, sem permissão, inativo, anônimo, header inválido, ramo legado, equivalência antes/depois, mesmas views/policies restritivas, idempotência, guard de alteração de helper, rollback e linhas intactas.
- Contexto: 36 checks: grupo com IDs de pedidos/setores diferentes, repetidos, escalar, metadados inválidos, contador/resumo projetados, rótulo do child lot autorizado, mensagem original, parâmetros inválidos, anonimato, RLS, comportamento global, ACL/SECURITY INVOKER, idempotência, rollback e linhas intactas.
- Fixtures carregam as definições reais dos helpers guardados, da lista/resumo e da view autorizada. Dados são sintéticos. A view de fallback unowned da fixture é reduzida à relação de alertas; testes em produção foram somente leitura e verificaram o conjunto autorizado real.

Rollback da política: `supabase/rollbacks/20261020154729_mes_alert_read_scope_initplan.sql`.
Rollback do contexto: `supabase/rollbacks/20261020155346_mes_alert_client_lot_context.sql`.
Ambos restauram apenas a definição guardada se a versão aplicada ainda corresponder, sem alterar linhas de negócio, memberships ou permissões.
