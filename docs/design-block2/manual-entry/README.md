# Baixas manuais — referência 7

Implementação no checkout `Gilsantosz/ac-prod`, branch `codex/leoflow-reference-block2-20261102`, base `3e937a1df6af0911a84b9aa338266601b86ce9d8`. O root cuida da ativação da rota e navegação; esta unidade cuida da página, helpers de leitura e QA. Nenhum write remoto de negócio foi usado na validação.

## Composição e dados

A tela usa o cabeçalho com dia, data brasileira, turno e célula; formulário e resumo em duas colunas; saldo da etapa; quantidade, operador, observações e ações; sete etapas no resumo; histórico com filtros por lote, célula e operador. O aviso demonstrativo “Página em espera” da referência não é exibido na tela operacional.

Os números do resumo são provenientes do agregado da etapa: produzidas = `required_pieces - remaining_pieces`. O resumo principal identifica a etapa selecionada para não apresentar seu volume como um total independente de todas as etapas do lote. Etapas sem acesso, roteiro ou resposta confirmada exibem “—”, nunca um saldo zero inferido. Não foram inventados lotes, operadores, programas, peças ou códigos a partir da imagem.

Os nomes de operador sugeridos vêm do usuário, da sessão operacional ou do histórico já autorizado; não foi adicionada consulta administrativa de pessoas. Na sessão operacional, célula, turno e operador ficam fixados ao contexto confirmado. Uma sessão sem posto confirmado não registra baixas. A página confere novamente a sessão viva, o posto, o turno e o operador no instante do envio, incluindo a expiração ainda não percebida pelo hook.

## Contratos e limites

- `registerManualQuantitativeEntry` permanece byte a byte igual ao HEAD. A única gravação continua sendo a RPC atômica `register_untraceable_stage_quantity`, com o identificador do evento e o tratamento de resposta incerta já existentes. Nenhum insert alternativo, peça sintética ou baixa em cascata foi introduzido.
- A página usa as permissões existentes de visualização e registro pela regra da rota. O formulário exige lote ativo, célula com `manual_quantity_allowed`, contexto operacional válido, saldo confirmado, quantidade inteira positiva dentro desse saldo e operador informado. O servidor continua revalidando a transação.
- A lista inicial usa uma consulta de até 50 lotes, sem solicitar um RPC de saldo por lote. A seleção consulta apenas o lote escolhido, até sete etapas de células autorizadas, deduplicadas por etapa canônica, com concorrência máxima três. Não há chamada ao agregado completo `get_lot_route_stage_progress` pelo navegador.
- O novo helper de saldo usa `get_manual_volume_stage_progress(batchUUID, cellName)` e valida lote/etapa/quantidades. Um erro de permissão ou rede não é transformado em zero.
- O histórico estrito é uma opção adicional do serviço. Erros de permissão/rede são exibidos. O fallback legado só é usado no modo estrito quando a relação primária não existe; um histórico primário vazio confirmado permanece vazio. Chamadores legados sem `strict` mantêm o comportamento anterior.
- A data inicial e os limites do dia usam `America/Sao_Paulo`, incluindo o intervalo de consulta com offset `-03:00`. A data selecionada é mostrada em `dd/mm/aaaa` e enviada explicitamente no lançamento.
- O histórico mostra até 30 registros mais recentes da data selecionada. Os filtros atuam sobre esses registros e a tela informa esse limite.
- As leituras recebem `AbortSignal`. Identidade, versão de permissão, setor/generation e sessão operacional compõem o escopo; mudanças escondem imediatamente o draft e dados antigos, abortam leituras e ignoram resultados tardios. O lock síncrono de envio e a barreira local de escrita impedem reenvio concorrente e troca de setor durante o write.

## Evidências

O antes foi capturado no worktree congelado `/private/tmp/leoflow-block1-release-3e937a1`, usando apenas symlink ignorado de dependências e um harness temporário removido ao concluir. Os quatro contextos usam o mesmo conjunto sintético de lote, células, políticas, saldos e histórico. A fonte congelada não recebeu alteração de produto.

O E2E usa uma sessão de autenticação sintética restaurada pelos providers reais de autenticação e setor, intercepta todas as APIs e bloqueia outros hosts e websockets Supabase. O harness direto evita carregar o Dashboard, que não faz parte desta unidade. Os writes do teste de transação são respostas sintéticas locais: quantidade acima do saldo não é enviada; clique duplo gera um único envio; a resposta perdida é reenviada com a mesma identidade e produz uma única transação na fixture; o saldo atualizado é consultado novamente. Há casos de saldo indisponível/retry, perfil de consulta e troca real de setor pelo provider.

Os testes unitários cobrem o writer e contexto existentes, helpers de leitura estrita, BRT, concorrência três, lote selecionado, quantidade máxima, erro/retry, vínculo da sessão, revisão de permissão e descarte de respostas antigas. As assertions existentes não foram removidas. O harness antigo de composição foi adaptado ao provider de setor, UUID sintético válido e seletor identificado por label.

Consulte `receipt.json` e `SHA256SUMS.json` para resultados e hashes finais. As capturas de antes/depois foram inspecionadas visualmente em claro/escuro e desktop/mobile. Não é afirmada impressão física, teste com 200 sessões, homologação remota ou publicação.
