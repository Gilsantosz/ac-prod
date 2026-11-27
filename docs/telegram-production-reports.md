# Relatórios de produção pelo Telegram

Integração de texto do AC.Prod2 / LeoFlow. Usa o cron existente do Supabase (`run-send-scheduled-reports`, a cada dez minutos), sem cron no Cloudflare. Novos destinos e agendamentos começam pausados.

## Configurar e ativar

1. Entre no LeoFlow com uma conta administradora e selecione o setor correto.
2. Em **Controle Operacional & Acessos → Agendamentos → Canal de entrega → Telegram**, valide e guarde o token de um bot dedicado do BotFather. O servidor o guarda no Vault; a tela nunca devolve a credencial.
3. Confira o consumo agregado da organização e os limites do ciclo no painel Supabase. Registre a conferência na tela. Esse registro é uma confirmação do administrador, não uma consulta automática às cotas. Sem ele, envios produtivos e ativação ficam bloqueados. Não há promessa de custo zero: o executor usa a capacidade do plano existente.
4. Adicione o bot somente ao grupo/canal escolhido, cadastre o ID (e tópico opcional) e clique **Verificar**. A verificação faz apenas `getMe`, `getChat` e `getChatMember` e mostra a identidade efetiva do destino.
5. Crie o agendamento pausado: horário de Brasília, frequência, período, turnos e células. Para turno encerrado, selecione um turno e informe sua janela real. A data produtiva do turno noturno é a data do início.
6. Clique **Preparar teste**, confira o grupo na prévia e confirme o envio. Essa primeira mensagem é fixa e não contém dados de produção. Após aceitação, ative o grupo.
7. Confira a prévia produtiva e ative o agendamento. O horário indica elegibilidade; o cron pode iniciar até dez minutos depois. Dias produtivos seguem o calendário do setor, incluindo exceções de fim de semana e feriados.

O Resumo Diário oferece **Enviar pelo Telegram**, com os filtros atuais e confirmação da prévia. O Histórico mostra conteúdo congelado, partes, identificadores aceitos e falhas. Os links enviados exigem login e seleção do setor autorizado e abrem o relatório salvo, preservando o cálculo utilizado no envio.

## Painel visual enviado junto da mensagem

Em **Administração → Envio de relatórios**, a opção **Incluir gráfico de produção e metas** envia um PNG com cartões de resumo, indicador circular do melhor atingimento medido e comparativos de produzido × meta por célula. O destaque identifica a célula e sua unidade; não representa a eficiência global do setor. O painel conta células distintas e informa separadamente os comparativos por unidade, sem somar peças, metros e chapas.

Verde indica meta atingida e laranja indica atingimento abaixo de 100%. O traço azul da barra marca 100%; valores acima de 200% mantêm o percentual real e uma indicação de barra limitada. Sem apontamentos e medições físicas pendentes ficam sem barra ou percentual de produção. O círculo tem limite visual de 100%, mantendo o percentual real no centro.

Cada imagem contém até oito comparativos, com limite de quatro imagens e 500 KB por PNG. A mesma imagem congelada aparece na prévia, no Histórico e no relatório salvo. O design fica registrado em `charts[].design`; mudanças cosméticas preservam a chave da entrega e não repetem automaticamente um fechamento já aceito. Para reenviar um relatório anterior com o novo visual, prepare uma **Nova revisão** com motivo, confira a prévia e envie ao destinatário selecionado.

A imagem incorpora a logomarca original usada pelo sistema, com verde e amarelo da marca. Seu hash é registrado em `charts[].logoSha256`. A legenda da imagem oferece **Abrir painel interativo**, com login e o mesmo setor/relatório autorizado. O painel permite selecionar unidade, célula e situação da meta, além de expandir os detalhes de cada célula. Os valores e as barras respondem à seleção sem misturar unidades nem modificar o relatório enviado.

Em **Ver dados atualizados deste período**, o usuário abre o Resumo Diário com a mesma data, setor e filtros de origem. Essa visualização responde às metas/apontamentos atualizados pelo transporte já existente, com atualização automática de 30 segundos na visão diária enquanto a página está ativa e invalidação pelos eventos do sistema. A imagem na conversa Telegram é estática; cada novo envio gera uma imagem com o conteúdo daquele relatório. A interação ocorre no painel protegido do LeoFlow.

## Comportamento e segurança

- A tela e o servidor usam o mesmo motor canônico de metas, vigências, aprovação e unidades. Peças, metros, chapas e capas permanecem separados. Falha em qualquer página de dados bloqueia o relatório inteiro.
- Setor vem de `private.ws_ownership`, com o mesmo transporte protegido do sistema. Cada execução do cron resolve o contexto canônico do agendamento e usa um cliente independente. Agendamentos sem vínculo ativo são bloqueados.
- A chave de negócio reúne setor, tipo, período produtivo, turnos/células normalizados, destino, tópico, versão do bot e revisão. Prévia manual equivalente não repete a ocorrência enviada. Em novas execuções automáticas, a chave inclui também o agendamento e seu horário previsto persistido: outra ocorrência diária pode enviar o mesmo último dia produtivo. Recuperar ou repetir a mesma ocorrência não publica suas partes já aceitas. Ocorrências antigas preservam suas chaves e snapshots.
- Snapshot e entrega pendente são persistidos antes do Telegram. Cada parte passa por `pending → inflight → sent`, com `message_id`. A confirmação representa aceitação pela plataforma, sem garantia de leitura no grupo.
- `429` respeita `retry_after`, com limite de três tentativas por parte. Timeout, resposta inválida, erro do servidor ou falha ao persistir aceitação ficam **a confirmar**. Não há reenvio automático de resultado incerto. Confira o grupo antes de preparar uma nova revisão com motivo.
- Mudar a credencial pausa todos os agendamentos Telegram e exige nova verificação e teste. Editar destino ou pausar grupo pausa os agendamentos relacionados. Cada parte revalida permissões atuais, destino e pausa antes de chamar o Telegram.
- O token não aparece em VITE, localStorage, retornos da API, snapshots ou logs. O Vault só é acessado por função privada com wrapper restrito ao `service_role`. Sem `allow_paid_broadcast`.
- A implementação limita o claim a dez agendamentos por invocação e a recuperação a três execuções, não adiciona polling de Telegram na interface e seleciona apenas os campos usados nos cálculos. Calendário e metas também são paginados.

## Validação e publicação

Migração: `20261008161823_telegram_production_reports.sql`, com versão alinhada ao registro efetivo do Supabase após aplicação pelo conector.
Edge functions: `telegram-reports` (JWT), `send-scheduled-reports` (autenticação cron/manual existente), `schedule-report-job` (JWT), `sendDailyClosure` (JWT). Os módulos `_shared` são enviados junto de cada entrypoint. Nenhuma chave de serviço vai ao frontend.

CI verifica lint, TypeScript, regressões do Resumo Diário, paginação, limites e erros do Telegram, migração/RLS num PostgreSQL isolado, idempotência, leases, partes e preservação do histórico. Os testes de interface interceptam todas as chamadas Supabase e usam identidades sintéticas: nenhum teste chama Telegram real nem altera produção. `build-info.json` identifica o commit servido.

O snapshot guarda os totais e a cobertura, sem copiar os apontamentos brutos para o histórico. O teste representativo usa 2.501 apontamentos e 1.502 revisões de metas, com valores relevantes depois da primeira página. Testes do executor usam o PostgreSQL isolado e simulam apenas a resposta externa, incluindo cliques concorrentes, pausa entre partes, 429 e perda da confirmação no banco.

Snapshots e metadados ficam preservados, sem exclusão automática nesta versão. Uma política de retenção deve considerar auditoria e uso de disco antes de qualquer limpeza. Não há consulta automática à margem restante do ciclo de cobrança; a ativação depende da conferência do administrador.

## Diagnóstico: envios automáticos parados

Entre 02/11 e 27/11/2026 nenhum relatório agendado foi enviado. As views de setor chamavam `private.file_job_actor_v1()` sem permissão para `service_role`, e o executor parava ao resolver o último dia produtivo. A migração `20261127163750_report_delivery_service_role_recovery.sql` restaura a permissão e grava o canal correto na ocorrência. Também encerra as ocorrências presas como `REPORT_SERVICE_PERMISSION_DENIED`, sem reenviá-las.

Para conferir rapidamente:

- `net._http_response` deve mostrar `processed` com resultados e não apenas `[]` no horário do agendamento.
- Nenhuma linha de `report_schedule_runs` deve continuar em `processing` por mais de dez minutos.
- Como `service_role`, com o cabeçalho `x-client-info: acprod-workspace/1/<setor>`, `select 1 from sector_workspace.production_entries limit 1` precisa funcionar.

Uma nova função `private.*` usada nas views de setor também precisa de `GRANT EXECUTE ... TO service_role`. Sem ela, os envios param novamente.

## Pausar ou reverter

Primeiro pause os agendamentos Telegram e os destinos na própria tela; isso impede novas partes no banco e no executor. Preserve runs/deliveries/snapshots para auditoria e confira qualquer envio a confirmar no grupo. Mantenha os destinos pausados se o consumo exigir suspensão. A integração reutiliza o cron de e-mail; não o exclua.

Para reversão de aplicação, publique o frontend do commit anterior e as Edge functions correspondentes no mesmo projeto. Os campos adicionados mantêm `email` como padrão, portanto a migração pode permanecer e preservar histórico. Não remova tabelas nem restaure o banco inteiro. Se reverter também o claim, restaure sua definição anterior versionada no commit base; o limite de lote não afeta fórmulas nem e-mails.

O arquivo `supabase/rollbacks/20261008161823_telegram_production_reports.sql` pausa todos os destinos/agendamentos Telegram antes da reversão de código, sem excluir dados nem alterar o cron compartilhado. A aplicação desse arquivo é uma ação administrativa separada; ele não é executado automaticamente.

Depois de qualquer publicação, confira o `build-info.json` de `https://leoflow.net`, o estado das funções e o Histórico. A migração sozinha não configura bot, não escolhe grupo e não ativa envios.

