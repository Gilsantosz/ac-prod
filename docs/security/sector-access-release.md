# Setores: preparação, ativação e validação — AC.Prod2

A instalação começa em **preparação**, mantendo as regras anteriores de acesso. O administrador cadastra setores, células, operadores e contas pela nova tela e só depois aciona **Ativar controle por setor**. Nenhuma autorização é deduzida automaticamente dos operadores vinculados.

O alvo verificado é o projeto Supabase `uozuzdfvnufsjsonswag`, aplicação Cloudflare `ac-prod2`, embora o checkout tenha o nome `AC.Prod`. As duas migrações foram homologadas em PostgreSQL 17 descartável e instaladas em produção em 27/09/2026 às 23:16 UTC, sob as versões `20260927231610` e `20260927231621`. O controle continua em preparação, sem setores ou vínculos criados. O [pós-instalação](sector-production-validation.json) confirmou definições preservadas, regras neutras em preparação, leituras legadas intactas e nenhum novo finding no Advisor.

## Garantia e limite de escopo

O isolamento cobre painel/TV, produção, metas, calendário, qualidade e os caminhos de agregação usados por essas fontes. Não representa uma reclassificação universal de toda a rastreabilidade por peça/lote. Os fluxos operacionais que antes consumiam totais globais precisam respeitar o DTO por célula ou exibir indisponibilidade; a migração inicial e o complemento de coleta devem ser homologados e implantados juntos.

## Modelo de autorização

- `sectors`: nome único, descrição, ativo, criador e versão de edição.
- `sector_cells`: cada célula pertence a um setor. Nomes equivalentes por maiúsculas/minúsculas/espaços não podem identificar células de setores diferentes.
- `sector_operators`: alocação operacional; não concede visualização à conta do operador.
- `sector_profiles`: concessão explícita de visualização à conta, válida somente enquanto a conta e o setor estiverem ativos.
- Administrador com `profiles.active IS TRUE` pode cadastrar, ativar e ver os dados globais. Contas inativas não herdam esse privilégio.

`save_sector_v1` salva cadastro e vínculos numa transação. Edição exige `expected_updated_at`; uma versão antiga não pode substituir concessões mais recentes. Identidades inexistentes e células já vinculadas a outro setor são recusadas sem persistência parcial. Opções retornam campos mínimos, sem PINs, hashes ou credenciais.

## Preparação e ativação

`private.sector_access_control.enforced` começa `false`. Enquanto estiver assim, os helpers existentes chamam cópias privadas das definições anteriores; as novas políticas restritivas ficam neutras e os guards de agregação preservam a execução legada. O complemento da coleta também deve desviar para seu DTO restrito somente quando o controle estiver ativo.

`get_sector_access_status_v1` retorna `enforced` e `can_manage`. Somente administradores recebem contagens de configuração, inclusive `unassigned_profile_count`: contas ativas não administradoras sem concessão a um setor ativo com célula. Esse número aparece antes da confirmação de ativação.

`activate_sector_access_v1` exige administrador ativo e pelo menos um setor ativo com célula e conta ativa autorizada. A operação é idempotente. Não existe botão de desativação na UI; reversão é um procedimento técnico coordenado. Ao ativar, contas não administradoras sem vínculos passam a não receber dados setoriais. Cadastro de operador, `managed_cells` antigo ou permissão genérica `view_cells` não substituem a concessão de setor.

Falha ao consultar o status nunca significa preparação: o hook retorna `accessEnforced=undefined` e limpa os setores do render, bloqueando o carregamento. Troca de conta usa outra chave de cache; falha de refresh remove o último escopo autorizado.

## Fronteiras de leitura

Após ativação, helpers de célula usam os setores autorizados. Políticas restritivas são combinadas às permissivas preexistentes, inclusive `view_cells`, `manage_cells` e `SELECT true`. Nas tabelas grandes, o conjunto de células autorizado é calculado uma vez por consulta.

Produção e metas usam a mesma normalização de célula. Linhas globais do calendário (`cell IS NULL` ou vazia) são permitidas a contas com ao menos um setor autorizado, preservando o cálculo dos dias úteis.

Os caches `production_cell_lot_states`, `production_lot_stage_aggregates` e `production_lot_stage_counter_shards` são negados a contas restritas quando o controle está ativo. Embora o primeiro possua nome de célula, seu conteúdo vem de totais compartilhados por etapa; filtrar só o rótulo não protege os dados. As views auditadas usam `security_invoker=true`.

| Rotinas | Consumidor / efeito após ativação |
| --- | --- |
| `get_general_lot_tracking`, `_base`, `_bundle_v1` | Acompanhamento integral de lotes e assistente: admin; painel setorial não monta esse agregado. |
| `get_lot_route_stage_progress`, `get_lot_route_completion_metrics`, `get_lot_route_metrics_bundle_v1` | Totais de todas as etapas: admin. |
| `get_authorized_tracking_group_snapshots` | Cache global: admin; não há acesso direto por conta restrita. |
| `get_traceability_piece_groups_v1` | Agrupamento integral de peças no histórico: admin. |
| `get_cover_progress` | Embalagem/expedição: progresso integral indisponível à conta restrita até existir DTO por setor. |
| `calcular_integridade_do_lote` | Tela de integridade: agregado integral indisponível à conta restrita. |
| `get_collection_context_summary` | Complemento retorna apenas fatos de células autorizadas; consumidores não podem enriquecer com totais globais. |
| `get_operator_shift_kpis_v2` | KPI próprio do operador: preserva sessão original e restringe contagem às células autorizadas após ativação. |
| `get_collection_dashboard_snapshot_v2` e ambas as assinaturas de `v3` | Complemento usa fatos da célula autorizada; não reutiliza cache compartilhado de etapa. |

As três implementações internas legadas `_impl` e `get_collection_route_stage_metrics` não concedem `EXECUTE` a `authenticated` no ambiente auditado. O guard das rotinas globais é efetivo somente após ativação.

A migração complementar publica `get_dashboard_sector_release_v1`, marcador sem dados acessível ao papel `anon`, com `release_version=20260927_dashboard_sectors_v1` e `ready=true`. O deploy deve exigir esse marcador antes de publicar o frontend. O rollback retorna `ready=false`, impedindo uma publicação sobre o banco revertido.

## Teste reproduzível em contêiner independente

Exporte **somente o esquema** de um ambiente local/staging que represente a versão anterior. Não são necessários dados ou credenciais de produção no fixture:

```sh
pg_dump "$SECTOR_SCHEMA_SOURCE_URL" --schema-only --no-owner --no-privileges \
  --schema=public --schema=private --schema=auth --schema=extensions \
  > /tmp/sector-baseline-schema.sql
bash scripts/test-sector-access-db.sh /tmp/sector-baseline-schema.sql
npm run test:unit -- src/lib/sectorService.test.js src/hooks/useSectors.test.jsx
```

O script cria um contêiner novo PostgreSQL 17, sem rede ou portas publicadas, e não acessa o banco de origem. Ele aplica a migração inicial, testa preparação→ativação e RLS, aplica o complemento, testa a coleta restrita, executa rollback e verifica as definições restauradas e testa o marcador de release como `anon` antes e depois da reversão. Remove apenas o contêiner que criou. `SECTOR_TEST_IMAGE` permite definir outra imagem compatível; a imagem padrão tem versão fixa.

Os artefatos ficam em `test-results/sector-access-db/<timestamp>/`: logs por etapa, hash SHA-256 do esquema/migrações e `result.json`. É possível passar outro diretório como segundo argumento. Um teste que falhar retorna código diferente de zero e registra a etapa em `last_phase`.

A suite inicial testa instalação sem mudança do acesso legado; ativação não autorizada/incompleta; conta sem concessão; administrador ativo/inativo; duas contas de setores diferentes; produção/metas; célula com espaço final; colisão canônica; calendário global; grants diretos; promoção do próprio perfil; save atômico; edição concorrente; desativação; RPCs globais e caches. A suite complementar deve usar duas células da mesma etapa e um cache com valor sentinela alto, provando que esse agregado não aparece no DTO restrito.

## Implantação e reversão

1. Executar as duas migrações e suites em staging isolado, consultar advisors e verificar ACLs efetivas. Não criar infraestrutura paga implicitamente.
2. Publicar banco e aplicação em modo preparação. O frontend não interpreta uma RPC de status ausente/indisponível como acesso global.
3. Administrador cadastra setores e vínculos pela tela e revisa a contagem das contas que ficarão sem acesso.
4. Validar painel, TV, metas, qualidade, exportações e coleta com os papéis relevantes. Rotinas da matriz que continuarem globais devem exibir indisponibilidade para contas restritas, sem fallback que restaure o vazamento.
5. Administrador confirma a ativação. Verificar novamente consultas diretas e troca de setor/conta. Não afirmar publicação antes de haver evidência de build/deploy e testes no ambiente alvo.

A migração inicial preserva as definições anteriores de funções e políticas em tabelas privadas sem privilégios de cliente. `supabase/rollbacks/20260927231610_sector_access_dashboard.sql` restaura as definições, retira os limites adicionados, marca o controle como desativado e desabilita ativação/gravação por cliente. Mantém setores, vínculos e dados de produção para recuperação. A reversão também restaura o acesso amplo anterior; deve acompanhar a reversão do frontend e interromper a implantação, não ser apresentada como correção de segurança.
