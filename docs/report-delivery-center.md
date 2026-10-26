# Envio de relatórios no LeoFlow

Acesse **Administração → Envio de relatórios** (`/envio-relatorios`) e selecione o setor. LSM e CS têm grupos, agendamentos, destinos e histórico separados. Na aba **Envios**, os botões **Telegram**, **E-mail** e **WhatsApp** escolhem o canal. E-mail e Telegram reutilizam o executor existente a cada dez minutos. WhatsApp permite conferir e compartilhar o texto; a automação depende da conexão oficial empresarial indicada na tela.

## Destinatários e grupos

Na aba **Destinatários**, busque pelo nome, telefone ou e-mail e selecione uma conta ativa do setor. Informe o celular, marque **Receber relatórios** e clique **Salvar e vincular Telegram**. O sistema grava o telefone e já prepara o link individual. O bot existente é reutilizado: não há uma chave API por número ou grupo. Para números brasileiros, informe DDD e número; o sistema acrescenta `+55` ao salvar. Para outro país, informe `+` e o código internacional. Alterar o telefone invalida o vínculo anterior do Telegram.

Na aba **Grupos de contatos**, clique **Criar grupo**, dê um nome e marque os contatos da lista. A busca aceita nome, telefone ou e-mail. A opção **Somente contatos com telefone cadastrado** facilita a seleção dos números já registrados e pode ser desmarcada para incluir contatos de e-mail. **Selecionar resultados** adiciona todos os contatos encontrados sem apagar as escolhas anteriores; **Limpar seleção** remove a seleção. O grupo mostra quantos contatos estão prontos para Telegram. **Criar envio para este grupo** abre o formulário com o grupo selecionado. O grupo é uma lista de distribuição: cada membro recebe sua própria mensagem. Quem aparece diretamente e também em um grupo recebe uma única entrega por ocorrência.

Para selecionar uma lista de números, abra **Adicionar lista de celulares**, cole os celulares com DDD (um por linha, ou separados por vírgula/ponto e vírgula) e clique **Adicionar contatos encontrados**. A lista usa somente contas já cadastradas neste setor. Números repetidos entram uma vez; números não cadastrados, inválidos ou compartilhados por várias contas são indicados para conferência. Não são criadas contas ou permissões automaticamente.

Também é possível criar um grupo dentro do formulário de envio: clique **Criar grupo de contatos** em **Quem recebe**. Ao salvar, o grupo fica selecionado e o nome e o horário do envio são preservados. Uma falha na leitura dos integrantes bloqueia a edição do grupo; uma falha na gravação mantém o rascunho. Integrantes indisponíveis exigem uma remoção explícita antes de substituir a lista.

O relatório de cada membro usa a interseção entre as células do setor, as células autorizadas ao membro e os filtros do agendamento. Membros inativos, sem acesso ao setor ou sem células no recorte não recebem conteúdo. O executor confere o acesso novamente antes da entrega. O histórico guarda o texto e o resultado de cada destinatário.

**Excluir contato** pede confirmação e remove o destinatário dos envios e grupos do setor. A conta de acesso e o histórico são preservados. A lista **Contatos removidos** permite restaurar o cadastro; confira o recebimento e refaça a conexão antes de voltar a enviar. Uma agenda sem destinatário válido continua mostrando sua intenção de ativação, mas não publica dados para destinos removidos.

## Conexão do bot e confirmação do celular

Quando a tela informa **Bot do setor já configurado**, use a conexão existente. O cadastro dos celulares não pede token. O campo de credencial fica em **Configuração do Telegram → Trocar bot (opcional)** e só é necessário se o administrador decidir substituir o bot.

Se o setor ainda não tem um bot configurado, faça a configuração inicial uma única vez:

1. No Telegram, abra o **@BotFather**, envie `/newbot`, escolha um nome e um usuário terminado em `bot`.
2. No LeoFlow, em **Envios**, selecione **Telegram** e abra **Configuração do Telegram**. Cole o token somente no campo protegido **Token do bot dedicado** e clique **Validar e guardar**.
3. O servidor valida o bot, guarda o token no Vault e instala um webhook autenticado. Nenhum token é devolvido ao navegador. Registre a conferência das cotas de uso antes de ativar envios produtivos.
4. Na aba **Destinatários**, use **Salvar e vincular Telegram** ao cadastrar o celular, ou **Vincular Telegram** para gerar outro link de um contato já salvo. O link vale por 24 horas. Entregue o link somente a essa pessoa; ela abre o bot e toca em **Confirmar meu telefone**, compartilhando o próprio contato. O telefone precisa corresponder ao cadastro.
5. Após a pessoa confirmar o número, clique **Verificar confirmação** e depois **Enviar teste e ativar**. O teste não contém dados de produção e utiliza o mesmo registro durável de entregas dos relatórios.

A API de bots usa o identificador da conversa. O telefone serve para cadastrar e comprovar o vínculo; a pessoa precisa iniciar o bot uma vez. Um grupo no Telegram continua disponível como destino opcional compartilhado e exige verificação e teste próprios.

## Agendamento

Em **Envios**, escolha o canal e clique **Novo envio Telegram** ou **Novo envio por e-mail**. O formulário organiza **Quem recebe** e **Quando enviar**. Escolha grupos e/ou contatos individuais, nome e horário de Brasília. Telegram usa **Último dia com produção válida** e inclui o painel do Resumo Diário por padrão. Períodos alternativos continuam disponíveis. **Personalizar relatório** reúne turnos, células e a opção de destino compartilhado no próprio Telegram; no e-mail, reúne tipos de relatório e formatos.

Clique **Salvar envio**. No Telegram, o novo envio começa pausado. **Ver relatório e enviar** abre a prévia; o botão da prévia envia somente após os vínculos e testes necessários. **Ativar automático** habilita o agendamento, e **Pausar automático** o suspende. No e-mail, a opção **Ativar envio automático ao salvar** aparece no formulário. A checagem ocorre a cada dez minutos; a elegibilidade inicia no horário configurado. Cada ocorrência automática usa o horário previsto como parte de sua identidade, mesmo quando o último dia com produção continua igual. Tentativas repetidas da mesma ocorrência não duplicam mensagens já aceitas.

Editar um envio existente preserva sua ativação. Alterar telefone, destino ou bot pode exigir nova verificação da conexão, mas não altera a intenção do agendamento para pausado. Erros de leitura anteriores ao envio recebem tentativas limitadas entre dez e sessenta minutos, mantendo a agenda ativa. Falhas de conexão continuam visíveis e precisam ser resolvidas antes de uma entrega válida.

## Conteúdo e WhatsApp

Novas mensagens do Telegram e a prévia do WhatsApp usam o gerador validado do relatório manual: quantidades positivas por item, unidade e turno, supervisores preenchidos e totais de ausências por célula/turno. Ausências individuais, justificativas, observações livres e mensagens personalizadas não entram no documento externo. Quantidades manuais já contabilizadas são deduzidas antes de acrescentar os demais apontamentos, evitando contar a mesma produção duas vezes. Um conflito entre as duas leituras bloqueia a prévia e pede atualização. Relatórios salvos anteriormente conservam o texto congelado da revisão enviada.

O texto, as tabelas de produção exportadas e os e-mails produtivos omitem itens sem produção positiva. A filtragem não apaga campos nem modifica os dados salvos. Outros indicadores, como metas e paradas dos painéis existentes, conservam seus cálculos próprios.

Na aba **WhatsApp**, escolha data, turno e contato e clique **Conferir relatório**. A prévia é limitada às células permitidas para esse destinatário, sem criar uma entrega ou enviar uma mensagem. **Copiar relatório** e **Abrir WhatsApp para conferir** permitem o compartilhamento confirmado no aplicativo. Ter o aplicativo WhatsApp ou WhatsApp Business no celular não configura a API empresarial: **o envio automático deste canal permanece inativo** até conectar um número e as credenciais oficiais e configurar o modelo de mensagem aprovado. Nenhum token deve ser enviado no chat.

Não existe um horário global imposto: cada setor e grupo escolhe seu horário e conteúdo. Os destinos e contas reais devem ser cadastrados pelo administrador. Para produção, todos os membros precisam estar vinculados e testados. Um grupo Telegram interno admite até 50 contas; listas maiores precisam ser divididas.

## Falhas e retomada

O banco cria a lista congelada e todas as execuções dos membros numa transação antes de qualquer envio externo. Cada mensagem usa uma chave da ocorrência e uma trava durável. Uma confirmação ausente após tentativa de publicação fica **Envio a confirmar**; o executor não repete cegamente essa mensagem. Uma limitação HTTP 429 gera uma nova tentativa com prazo registrado. Remover um membro ou revogar células impede partes ainda não enviadas.

**Histórico** mostra e-mail e Telegram. Uma nova revisão do Telegram exige motivo, gera nova prévia e preserva a anterior. A reversão operacional pausa Telegram, conservando contatos, vínculos, histórico e e-mail: `supabase/rollbacks/20261010155743_report_delivery_contacts.sql`.

