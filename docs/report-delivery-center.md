# Envio de relatórios no LeoFlow

Acesse **Administração → Envio de relatórios** (`/envio-relatorios`) e selecione o setor. LSM e CS têm grupos, agendamentos, destinos e histórico separados. E-mail e Telegram reutilizam o executor existente a cada dez minutos.

## Destinatários e grupos

Na aba **Destinatários**, selecione uma conta ativa do setor, configure e-mail, telefone internacional (exemplo fictício: `+5511999999999`) e habilite o recebimento de relatórios. Alterar o telefone invalida o vínculo anterior do Telegram. Na aba **Grupos**, cadastre uma lista de contas do LeoFlow. O grupo é uma lista de distribuição: cada membro recebe sua própria mensagem. Quem aparece diretamente e também em um grupo recebe uma única entrega por ocorrência.

O relatório de cada membro usa a interseção entre as células do setor, as células autorizadas ao membro e os filtros do agendamento. Membros inativos, sem acesso ao setor ou sem células no recorte não recebem conteúdo. O executor confere o acesso novamente antes da entrega. O histórico guarda o texto e o resultado de cada destinatário.

## Criar e cadastrar o bot

1. No Telegram, abra o **@BotFather**, envie `/newbot`, escolha um nome e um usuário terminado em `bot`.
2. No LeoFlow, em **Agendamentos**, selecione **Telegram**. Cole o token somente no campo protegido **Token do bot dedicado** e clique **Validar e guardar**.
3. O servidor valida o bot, guarda o token no Vault e instala um webhook autenticado. Nenhum token é devolvido ao navegador. Registre a conferência das cotas de uso antes de ativar envios produtivos.
4. Na aba **Destinatários**, gere o vínculo da pessoa. O link vale por 24 horas. Entregue o link somente a essa pessoa; ela abre o bot e toca em **Confirmar meu telefone**, compartilhando o próprio contato. O telefone precisa corresponder ao cadastro.
5. Clique **Enviar teste e ativar**. O teste não contém dados de produção e utiliza o mesmo registro durável de entregas dos relatórios.

A API de bots usa o identificador da conversa. O telefone serve para cadastrar e comprovar o vínculo; a pessoa precisa iniciar o bot uma vez. Um grupo no Telegram continua disponível como destino opcional compartilhado e exige verificação e teste próprios.

## Agendamento

Em **Agendamentos**, escolha e-mail ou Telegram, destinatários individuais e/ou grupos, horário de Brasília, período, turnos e células. No Telegram, deixe **Mensagens individuais aos destinatários abaixo** no campo de destino para usar a distribuição interna. Confira a prévia e ative o agendamento depois dos testes. A checagem ocorre a cada dez minutos; a elegibilidade inicia no horário configurado. Nenhum agendamento novo do Telegram começa ativo.

Não existe um horário global imposto: cada setor e grupo escolhe seu horário e conteúdo. Os destinos e contas reais devem ser cadastrados pelo administrador. Para produção, todos os membros precisam estar vinculados e testados. Um grupo Telegram interno admite até 50 contas; listas maiores precisam ser divididas.

## Falhas e retomada

O banco cria a lista congelada e todas as execuções dos membros numa transação antes de qualquer envio externo. Cada mensagem usa uma chave da ocorrência e uma trava durável. Uma confirmação ausente após tentativa de publicação fica **Envio a confirmar**; o executor não repete cegamente essa mensagem. Uma limitação HTTP 429 gera uma nova tentativa com prazo registrado. Remover um membro ou revogar células impede partes ainda não enviadas.

**Histórico** mostra e-mail e Telegram. Uma nova revisão do Telegram exige motivo, gera nova prévia e preserva a anterior. A reversão operacional pausa Telegram, conservando contatos, vínculos, histórico e e-mail: `supabase/rollbacks/20261010153626_report_delivery_contacts.sql`.
