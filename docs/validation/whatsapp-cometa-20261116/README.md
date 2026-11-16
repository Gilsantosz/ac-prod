# WhatsApp COMETA — 16/11/2026

O relatório **Andamento dos lotes** passa a apresentar o atendimento geral, os lotes gerais, as cargas e todos os pedidos de cada carga, com barras de seis blocos e quantidades de peças concluídas/previstas. Cargas são consolidadas pelo código dentro do setor, inclusive entre lotes diferentes. Cada pedido mantém a identidade composta `(batch_id, order_number)`; cada lote geral usa `batch_id`, sem unir importações pelo código exibido.

A RPC aditiva `report_recipient_lot_progress_v1` calcula peças lógicas únicas com a mesma regra canônica de `refresh_pcp_batch_progress`, mas executa somente leitura e **não chama esse atualizador**. Usa a contabilidade de raízes e peças efetivas, mantém reposições pendentes fora das concluídas, preserva etapas especiais com `normalize_route_step_code` e reconhece o crédito manual permitido e a baixa administrativa auditada. Percentuais de operações, somas de leituras e `planned_quantity` não substituem essa contabilidade. O PCP e seus cálculos existentes permanecem intactos.

A autorização exige serviço autenticado, ator ativo, setor selecionado, destinatário autorizado e cobertura de todas as células ativas do setor, tanto nas permissões quanto na seleção. Recortes insuficientes recebem `REPORT_LOT_FULL_SCOPE_REQUIRED`; não são apresentados como conclusão global. A leitura é limitada a 50 lotes gerais, 1.000 pedidos e 100.000 raízes. Exceder o limite causa erro explícito, sem totais parciais. Bases ainda pendentes são informadas separadamente.

A revisão final confirmou 208 pedidos ativos e 208 representados em produção, sem omissões atuais. A migration aditiva `20261116151735_cometa_complete_order_guard.sql` acrescenta uma conferência entre a população declarada de pedidos e a lista retornada: se um pedido ativo estiver sem raízes físicas elegíveis, o relatório falha com `REPORT_LOT_SOURCE_INCOMPLETE` em vez de omiti-lo ou inventar uma quantidade planejada zero. O teste isolado reproduz esse caso; o rollback restaura exatamente o corpo, as permissões e a configuração anteriores da RPC. A migration original já aplicada permanece intacta.

Arquivos principais:

- `supabase/migrations/20261116150157_recipient_cometa_progress.sql` e rollback correspondente: nova projeção autorizada, sem alterar as tabelas ou helpers canônicos.
- `supabase/migrations/20261116145856_whatsapp_cometa_text_limit.sql` e rollback correspondente: limite de 30.000 caracteres exclusivamente para `lot_progress`; os demais relatórios conservam 12.000. O rollback recusa reduzir o limite quando existem snapshots maiores já persistidos.
- `supabase/functions/_shared/recipientDeliveryPreview.ts`: integração da prévia imediata e do agendamento com a nova RPC.
- `supabase/functions/_shared/productionReports/lotProgressMessage.mjs`: projeção e formatação completas; valida identidades, soma de pedidos/lotes/totais e não inclui nomes de clientes. Horários de atualização ficam fora do texto, mantendo a prévia estável quando apenas metadados mudam.
- `tests/recipient-report-source/cometa-*.sql`, `tests/whatsapp-schedules/cometa-formatter.test.mjs`, `lot-progress.test.mjs` e `cometa-text-limits.sql`: regressões de dados, transporte e apresentação. O workflow `whatsapp-schedules.yml` cobre as duas migrations e os testes Node por wildcard.

A primeira tentativa de criar a RPC falhou transacionalmente porque o proprietário não podia definir o parâmetro protegido `acprod.collection_v3_projection_cache`. A correção removeu o `SET`: se a sessão excepcional de coleta tiver cache `on`, a RPC recusa a leitura com `REPORT_QUERY_INCOMPLETE`; não altera parâmetros nem privilégios. Em produção, a sessão normal `service_role` apresentou esse parâmetro nulo. A migração corrigida foi aplicada como `20261116150157`.

Validação concluída:

- 39 testes Node de relatórios, helper, formatter, escopo e agendamento; 51 testes do gateway, typecheck e build; 20 testes de interface/API, mais verificação Deno das funções Telegram e agendamento.
- PostgreSQL isolado: papel real `service_role`, transação `READ ONLY`, proprietário sem privilégio de configurar parâmetros protegidos, recusa do cache, reposições, etapas especiais, créditos, carga entre lotes, pedidos homônimos, revogação, limites e rollback. Tabelas e helpers canônicos foram comparados antes/depois e permaneceram intactos.
- RPC real em produção, sob `service_role` e somente leitura: **19.281 peças previstas, 14.040 concluídas, 7 lotes gerais, 208 pedidos e 85 cargas**; uma base pendente ficou fora dos totais. O destinatário de teste cobre as 13 células ativas. A consulta canônica independente coincidiu com os totais atuais dos sete lotes.
- Mensagem real completa: **10.750 unidades UTF-16, 11.744 bytes UTF-8 e 399 linhas**, incluindo todos os pedidos e cargas, sem truncamento. Conteúdo e identificadores reais não foram reproduzidos neste documento.

O teste pelo cron agendado para **12h06 de Brasília em 16/11/2026** gerou uma única entrega, reconciliada como `sent` às 12h08. O destinatário autorizado final 5386 confirmou o recebimento no formato solicitado. A agenda de teste foi encerrada automaticamente, sem repetição ativa. Antes de remover a RPC por rollback, é necessário restaurar o bundle anterior das funções que a utilizam.
