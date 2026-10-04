# PCP V3 — implantação incremental

O PCP passa a vincular uma importação existente a programações persistentes, com saldo por operação e revisões. Publicar programa trabalho; nenhuma ação do PCP grava produção, libera etapas ou altera indicadores.

## Estado desta entrega

- **Implementado:** ações por arquivo e no Histórico; origem canônica; busca e páginas de 25 Pedidos; máquina/data/turno/prioridade/sequência/quantidade/unidade; rascunhos; revisões imutáveis; publicação transacional; cancelamento; auditoria; vínculo ao Acompanhamento existente e retorno aos filtros.
- **Testado localmente:** suíte existente e nova, migração em PostgreSQL embarcado isolado, componente React real nos temas claro/escuro em 390 e 1440 pixels. Resultados em `docs/validation/pcp-v3/`.
- **Teste adicional no CI:** PostgreSQL 17 com dois usuários em conexões independentes disputando saldo e publicação aguardando uma confirmação produtiva. Verificar o resultado efetivo da execução no PR; a presença do teste não comprova aprovação.
- **Produção:** migração e ativação não executadas nesta etapa. `leoflow.net` continua na versão produtiva anterior. A flag nasce **desativada**. A branch utiliza o pipeline de prévias existente, sem substituir o domínio oficial.
- **Pendente de homologação:** Supabase Auth/Realtime e download do original em duas sessões reais; origem autorizada real; troca de setor durante requisição; publicação da aplicação integrada; medição na infraestrutura de homologação.

Não confundir as duas abas de navegador do teste de interface, que usam um serviço sintético, com duas sessões Supabase. As capturas são do componente implementado; não são telas do HTML demonstrativo nem comprovam deploy autenticado.

## Uso

1. Na Importação ou no Histórico, escolha **Planejar esta importação** depois do processamento confirmado. O arquivo não é importado novamente.
2. Confira arquivo, importação, lote geral e Pedidos. Baixe o original pela ação existente.
3. Escolha operação/unidade, pesquise o Pedido e distribua a quantidade entre postos autorizados. A seleção permanece ao mudar de página.
4. Salve o rascunho, valide e publique R1. Se o saldo mudar, atualize os saldos explicitamente, confira as quantidades, salve e valide novamente.
5. Para corrigir, crie R2. R1 continua vigente até R2 ser publicada atomicamente. Substituição/cancelamento exigem motivo.
6. **Abrir acompanhamento do lote** abre a página completa existente por ID canônico. **Voltar ao planejamento** restaura plano, revisão e filtros.

Atualizações remotas avisam que a revisão mudou e atualizam as listas/saldos. Edições locais não salvas são preservadas. O workspace existente remonta a página, cancela consultas e protege contra respostas do setor anterior.

## Regras de saldo e limites explícitos

- Usa `production_piece_accounting_for_scope`, `canonicalize_production_route` e `piece_requires_routing_step` existentes; confirmação é o estado canônico `completed_steps`, não soma de leituras.
- Uma necessidade tem raiz, peça efetiva, operação e ciclo. Original e reposição não viram duas entregas. Duplicidade/rejeição/bloqueio não viram confirmação.
- Rascunhos não reservam. Revisão vigente reserva apenas operações pendentes. Uma operação confirmada deixa de comprometer saldo; R2 desconsidera sua própria R1 na edição.
- Peças são inteiras. Metros aceitam três casas decimais e exigem dados explícitos de aplicação de borda. Reservas em unidades diferentes não duplicam a mesma operação.
- A base atual não fornece identidade canônica de chapa/capa por operação. **Chapas/capas ficam indisponíveis para publicação quando esse vínculo falta.** Dimensões, perímetro presumido e totais agregados não fabricam conversões.
- Baixas manuais agregadas sem identidade e Marcenaria manual não permitem deduzir operações pendentes por peça; esses casos exigem conferência da origem. Importação parcial mantém sua identificação e não é finalizada pelo planejamento.
- Capacidade é nominal, cadastrada por célula/data/turno e compartilhada entre postos. Sem parâmetros suficientes: **Capacidade não informada / Término não calculado**. Não há previsão finita nova.

## Autorização e sincronização

`view_pcp` autoriza consulta; `manage_pcp` autoriza edição. Publicar/cancelar exige também `publish_pcp_plans` explícito ou papel `admin`/`manager`. Nenhum perfil foi atualizado automaticamente.

RPCs exigem usuário ativo, setor autorizado e workspace correspondente. Tabelas privadas têm RLS; views públicas são `security_invoker` e somente leitura. Funções privilegiadas ficam em `private`; wrappers públicos são invokers e não concedem execução anônima. Downloads reutilizam o contrato existente.

Realtime publica apenas IDs de plano/setor e versão. A política exige associação ativa e `view_pcp`; requisições REST com workspace respeitam esse setor. A assinatura usa filtro de setor. Não há polling global, consulta por peça no frontend ou mudança no caminho da Coleta.

## Homologação e publicação

1. Use um banco isolado compatível com as migrações aplicadas do projeto `ac-prod` (`uozuzdfvnufsjsonswag`). A branch antiga `capacity-test` foi observada com `MIGRATIONS_FAILED`; não foi reaproveitada nem corrigida implicitamente. Criar uma branch nova no Supabase exige a confirmação de custo da ferramenta.
2. Execute a migração `20261004140637_pcp_v3_persistent_revisions.sql`; valide ACL/RLS e advisors. A migração é aditiva e não modifica tabelas, filas, triggers ou eventos industriais existentes.
3. Habilite apenas os IDs reais dos setores de homologação, por acesso administrativo ao banco:

   ```sql
   UPDATE private.pcp_v3_rollout
   SET enabled = true, sector_ids = :authorized_sector_ids::uuid[], updated_at = clock_timestamp()
   WHERE id;
   ```

4. Configure a prévia para o banco de homologação, sem colocar chave privilegiada no frontend. Use dois usuários reais com permissões/setores distintos e valide os casos pendentes acima.
5. Após aceitação, confirme backup/PITR e restauração, aplique a migração compatível no projeto produtivo com flag fechada, execute advisors e verificação autenticada. Não inserir fixtures ou arquivos DEMO em produção.
6. Faça o merge do PR validado. O Worker existente `ac-prod2` publica `main` por `npm run build` / `npx wrangler deploy`; branches usam `npx wrangler versions upload`. Confirme build/commit pelo `build-info.json`, deployment efetivo, assets, PWA e sessão real antes de habilitar a flag produtiva.

O build local usa configuração pública fictícia apenas para compilar. Ele não é um build apto a publicar manualmente em produção.

## Rollback sem apagar dados

```sql
UPDATE private.pcp_v3_rollout SET enabled=false, updated_at=clock_timestamp() WHERE id;
```

A versão nova volta ao planejamento anterior da sessão. Para rollback de aplicação, selecione a versão produtiva anterior no pipeline do mesmo Worker; referência observada antes desta entrega: `ae2a8441-60bc-49c7-bd38-cd2f2b547981`, deployment `e0753d99-dc20-4974-a697-d12cd86a87f7` de 2026-10-02. Reconfirme a versão imediatamente antes de qualquer rollback.

**Não dropar** tabelas/revisões/alocações/auditoria, não desfazer eventos de produção e não limpar filas offline ou armazenamento local indiscriminadamente. A flag interrompe o uso da V3, preservando o histórico para reativação e auditoria.

## Validação reproduzível

```sh
npm ci
npm run lint
npm run typecheck
npm run test:unit
npm run security:secrets
node tests/pcp-v3/database.mjs
npx playwright install chromium
node scripts/pcp-v3-browser-smoke.mjs
npm run build
```

O workflow `PCP V3 regression` também sobe PostgreSQL 17 descartável e executa `tests/pcp-v3/concurrency.py`. Nenhum runner aceita URL de banco produtivo.

O relatório SQL compara a consulta antiga de 100 ordens sem saldo com a nova página de 25 ordens e operações/compromissos. São trabalhos diferentes: os tempos medem custo adicional e tamanho da resposta em banco embarcado, sem latência HTTP; não comprovam melhoria equivalente ou SLO produtivo. Índices novos cobrem plano por origem/setor, revisão vigente, alocação por identidade operacional e auditoria por plano.
