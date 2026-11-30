# Diagnóstico de desempenho após a troca para Micro (29/11/2026)

Base: projeto Supabase `ac-prod` (sa-east-1, Postgres 17). Dados medidos em produção com
`pg_stat_statements`, `cron.job`, alertas de desempenho do Supabase e tabelas de coleta.
Regras de referência: skill `supabase-postgres-best-practices` (`.claude/skills`).

> O banco reiniciou às 23:06 UTC na troca para Micro. As estatísticas de consultas cobrem
> ~1h30 de domingo à noite (pouco uso), e as de uso de índices/tabelas zeraram. Os números
> abaixo mostram onde está o custo, mas não representam o pico de um turno. Repetir a medição
> numa terça ou quarta às 10h.

## Situação geral

| Indicador | Valor | Leitura |
|---|---|---|
| Tamanho do banco | 5,8 GB | Grande para a memória de uma Micro (1 GB) |
| Cache hit | 99,84% | Bom |
| Conexões máximas / em uso | 60 / 24 | Folga |
| Coleta: bipagem até processada | p50 0,11 s · p95 0,99 s · pior 7,6 s | **A coleta em si está rápida** |

## Achados, por prioridade

### 1. Conciliações de CSV gravam cópias inúteis (ALTO: velocidade da conciliação e 1,3 GB)
`private.external_packaging_decisions`: 592 mil decisões em 241 conciliações, **3,1 GB**
(2 GB só em JSON de estado da peça).

| Decisão | Linhas | JSON |
|---|---|---|
| Peça **já estava concluída** (nada muda) | 331.953 | **1,33 GB** |
| Concluída pela conciliação | 126.190 | 590 MB |
| Reposição solicitada/existente | 34.781 | 135 MB |

Na decisão `already_completed`, `private.external_packaging_apply` grava
`after_state = to_jsonb(p)` (a peça inteira) sem nenhuma mudança. **Cuidado:** os estados são
lidos pelas métricas de conclusão externa do Dashboard (`dashboard_external_completion_*`,
`calendar_external_metrics_v1`), que fazem parte do contrato "Comprovar release do Supabase".
**Proposta:** guardar só os campos usados pelas métricas (status, etapas, datas) em vez da linha
inteira, e uma retenção que compacte decisões processadas há mais de 30 dias (125 mil linhas).
Trabalho próprio, com testes do contrato antes e depois.

### 2. Tarefas automáticas rodando sem parar (ALTO: CPU e conexões da Micro)
18 jobs no `pg_cron`. Os de alta frequência somam **~19.600 execuções em 1h30** (3,6 por
segundo), mesmo sem uso, e cada execução grava 4 linhas em `cron.job_run_details`.

| Job | Frequência |
|---|---|
| `leoflow-file-jobs-v1-0` (+ `-1`, `-2` a cada 5 s) | **1 s** |
| `admin-batch-completion-worker-v1`, `flush_production_realtime_counter_deltas_v1`, `production-refresh-v1` | 2 s |
| `refresh-stale-collection-snapshots-v1` | 5 s |
| `leoflow-piece-reference-index-v2` | 10 s |
| `run-collection-v3-*`, `run-process-collection-inbox` | 15 s |
| `atualiza_oee_minuto`, `collection-immediate-release-snapshot-v1` (média 470 ms), `mes-alert-completion-sync-v1` (média 366 ms) | 1 min |

**Proposta:** fazer as filas de arquivo e de conclusão em lote "acordarem" quando chega trabalho
(como `wake_collection_v3_worker` já faz) e deixar o cron só como reserva a cada 15–30 s.
Avaliar desligar o registro de cada execução do cron (`cron.log_run`) se o Supabase permitir.

### 3. Telas de lote e consulta lentas (ALTO: carregamento das páginas)
| Função | Tela | Média | Pior |
|---|---|---|---|
| `get_order_consultation_view_v2` | Consulta de Lotes e Pedidos | **4,5 s** | 7,3 s |
| `get_mes_dashboard_summary_v1` | Dashboard MES | 3,6 s | 6,8 s |
| `get_lot_route_stage_progress` | Etapas do lote | 2,6 s | 6,3 s |
| `get_lot_route_metrics_bundle_v1` | Kanban / Acompanhamento | 2,4 s | 7,4 s |
| `get_general_lot_consultation_v1` | Consulta (lote geral) | 2,4 s | 4,7 s |
| `get_lot_special_pieces_v1` | Peças especiais do lote | 1,0 s | 7,2 s |

**Proposta:** `EXPLAIN (ANALYZE, BUFFERS)` de cada uma com um lote real, começando pela
Consulta e pelo bundle do Kanban (as mais chamadas). Índices e planos ajustados por migração.

### 4. Selo de alertas em toda página (MÉDIO: escala com usuários conectados)
`get_active_mes_alert_count_v1`: 189 chamadas em 1h30 de domingo, média 210 ms, pior 6,6 s,
com 1.100 alertas pendentes. Cada usuário refaz a contagem ao navegar após 30 s
(`MES_ALERT_QUERY_OPTIONS.staleTime`).
**Proposta:** guardar a contagem por setor, atualizada pelo job de alertas que já roda a cada
minuto, para a contagem virar uma leitura de uma linha. Revisar as regras que mantêm 1.100
alertas abertos (fadiga de alerta).

### 5. Login limitado a 10 conexões fixas (MÉDIO: configuração, sem código)
Alerta `auth_db_connections_absolute`: o servidor de Auth usa no máximo 10 conexões. Subir para
Micro **não melhora o login** enquanto isso for fixo.
**Ação do dono:** Supabase → Project Settings → Auth → conexões do banco → trocar para
**percentual**.

### 6. Índices
- **321 índices sem uso** apontados, a maioria nas tabelas de coleta
  (`production_collection_events` 24, `production_entries` 23, `production_pieces` 16). Índice
  sobrando deixa cada bipagem mais lenta. **As estatísticas zeraram no reinício: medir uma
  semana inteira antes de remover qualquer um.**
- 220 chaves estrangeiras sem índice (102 tabelas). Indexar só as usadas em filtros ou junções
  das telas lentas.
- 8 regras RLS permissivas duplicadas (`occurrences`, `operators`, `automation_rules`,
  `notification_configs`, `profiles`): unir cada par numa regra só.

## Próximos passos sugeridos
1. Trocar as conexões do Auth para percentual (configuração).
2. Repetir esta medição num horário de pico, com a semana inteira de estatísticas.
3. PR do banco: filas de arquivo/conclusão por evento + RLS duplicadas + contagem de alertas.
4. PR das telas lentas: Consulta e Kanban com `EXPLAIN` e índices.
5. PR da conciliação: decisões `already_completed` enxutas + retenção, com o contrato do
   Dashboard verificado.
6. Remoção de índices sem uso só depois da semana medida.
