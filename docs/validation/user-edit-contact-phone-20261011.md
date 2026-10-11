# Celular ao editar colaboradores — 11/10/2026

O formulário de edição carrega o celular do cadastro e permite adicionar, trocar ou remover o número. Números brasileiros com DDD são normalizados para +55; deixar vazio grava NULL. O campo não altera a opção de receber relatórios automaticamente.

O salvamento aguarda o resultado administrativo antes de fechar. Em caso de falha, o formulário conserva o número digitado e exibe o erro junto ao campo. O servidor atualiza o cadastro e o telefone na mesma transação, com auditoria e as proteções existentes de telefone duplicado e vínculo Telegram. A atualização invalida os caches de usuários e destinatários.

`admin-users` verifica a identidade autenticada e exige administrador e marcador do setor. A operação `admin_edit_profile_contact_v1(uuid,uuid,uuid,jsonb)` aceita somente os campos de edição, confere o setor autorizado do alvo, valida células e impede a própria mudança de papel. Somente service_role pode executar a função. O cliente bloqueia a troca de setor durante o salvamento e descarta respostas de um contexto substituído.

A migração aplicada tem a versão `20261011194205`. O rollback revoga o novo ponto de entrada depois da reversão do cliente e da Edge Function; contatos e histórico são preservados.

## Validação

- Suíte completa: 211 arquivos e 1.329 testes unitários aprovados.
- Lint, typecheck, contrato estático, sintaxe do worker, Deno check, auditoria de dependências (zero vulnerabilidades), secretlint e sete critérios de database-release aprovados.

- 11 testes direcionados de formulário e API: carregar/normalizar, remover, telefone inválido, falha sem perder o formulário, confirmação do servidor e troca de setor durante escrita.
- Dois testes de navegador: edição persistida e disponível em Destinatários usando o bot existente, e recusa de número duplicado com formulário preservado. Todas as requisições de dados foram interceptadas e os contatos eram fictícios.
- 141 verificações PostgreSQL de relatórios/Telegram. Incluem serviço exclusivo, administrador, setor, lista de campos, células, transação atômica, duplicidade, troca/remover telefone e confirmação preservada ao salvar o mesmo número.
- Banco real: teste com ROLLBACK confirmou gravação, auditoria e invalidação do vínculo anterior. O telefone real e a conexão Telegram foram preservados; nenhum relatório foi disparado nesse teste.
- Edge Function admin-users v13 publicada com JWT ativo. Os quatro arquivos remotos correspondem exatamente aos arquivos validados.
- Nenhum novo achado foi introduzido no advisor de segurança em comparação com o inventário anterior.

O mesmo bot configurado é utilizado pelos contatos e grupos do setor. O destinatário abre o link individual e confirma o próprio número uma vez; cadastrar ou editar um celular não cria bot nem exige nova chave API.

## Transporte validado com o SDK real

A conferência do salvamento publicado detectou uma recusa WORKSPACE_ACCESS_DENIED na linha 4 do RPC. O postgrest-js 1.19.4 do SDK 2.49.4 prefixa o x-client-info global com `postgrest-js/0.0.0-automated, `, que o banco recusa corretamente. A edição usa agora createWorkspaceClient: valida o setor com a credencial original do chamador e aplica o marcador canônico depois do processamento do SDK. As proteções do banco permanecem iguais.

Dois testes Deno com o SDK real e transporte inteiramente interceptado confirmaram o marcador exato no RPC e nenhuma escrita quando a autorização do setor falha. Deno check aprovado. O salvamento real em leoflow.net fechou o formulário; consulta posterior confirmou o telefone original e o destino Telegram ativo e verificado. Nenhuma mensagem foi disparada nesse teste.
