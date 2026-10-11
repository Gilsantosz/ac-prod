# Seleção de setor e controle de envio automático

## Comportamento

- Entrada com a marca LeoFlow, opções de setor centralizadas, cartões clicáveis e confirmação de acesso visível. No celular, os cartões ficam em uma coluna.
- Carregamento, falha de autorização e ausência de setores possuem estados próprios. A entrada direta em setor único e a restauração do setor da sessão continuam no provedor existente.
- Telegram e e-mail usam um controle destacado com status por texto, ícone e cor, descrição da ação e os botões “Ativar envio automático” / “Pausar envio automático”. A alteração aguarda a resposta e mostra confirmação ou erro.
- As operações existentes de ativação e pausa, permissões, isolamento e envio permanecem no servidor. Não houve migração nem alteração de Edge Functions.

## Verificação operacional em produção

Em 11/10/2026, foram feitas consultas de somente leitura no projeto `ac-prod` (`uozuzdfvnufsjsonswag`):

- Cron `run-send-scheduled-reports` ativo a cada dez minutos. As cinco respostas recentes conferidas retornaram HTTP 200, `success=true`, sem timeout. Não havia envios elegíveis naquele intervalo porque os cadastros estavam pausados.
- Dois destinos privados de LSM estavam confirmados, testados e ativos. O teste mais recente teve `delivery_state=provider_accepted` às 18:25 de Brasília; esse estado comprova aceitação pela plataforma, não leitura pelo destinatário.
- Consultas com contexto de LSM retornaram os respectivos agendamentos, grupo, contato e destinos. Em CS, retornaram zero desses registros; resolver um agendamento de LSM com o contexto de CS foi negado com `REPORT_SCHEDULE_NOT_FOUND`.
- Zero vínculos de contato/grupo/destino com setor divergente. A resolução real da audiência deduplicou a seleção direta e o grupo, devolvendo dois destinatários, cada um com suas células autorizadas.
- Após confirmação explícita do usuário nesta conversa, o agendamento diário `Resumo diário · Fechamento produtivo LSM` foi ativado às 19:27, com período `last_productive_day`. A persistência foi conferida no banco. A ação de ativação não dispara uma entrega manual.
- CS não possui agendamento ou destino cadastrado nesta verificação.

## Validação

- PostgreSQL isolado, migrações e núcleo real de entrega: 141 verificações aprovadas, incluindo distribuição individual, isolamento, telefone, retomada de partes, idempotência e recusa de destinatário não autorizado.
- Cálculo, escopo individual, agendamento e timeout: 17 testes aprovados.
- Transporte de setor, concorrência, troca de contexto e autorização de chamadas: 14 testes aprovados.
- Provedor do setor, descarte de exportações de um contexto anterior e sincronização: 16 testes aprovados.
- Navegador sobre o bundle de produção: 30 testes aprovados, incluindo os botões de ativação e pausa em Telegram/e-mail, persistência, troca de setor, visualização móvel e contatos/grupos.
- Gates atuais de publicação: sete verificações aprovadas, derivadas de `.github/workflows/deploy.yml`, somente configuração local e RPCs públicos de leitura.

Os testes de navegador usam identidades e dados sintéticos, interceptam as chamadas Supabase e bloqueiam o service worker apenas no contexto de teste. Nenhuma mensagem real é enviada por esses testes.

O horário é a elegibilidade do envio: o cron de dez minutos inicia a execução seguinte. Um relatório já aceito para a mesma pessoa, período e revisão é reutilizado pelo controle de idempotência; ativar o agendamento não força um reenvio do conteúdo já entregue. A prévia individual e o histórico preservam esse resultado.
