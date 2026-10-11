# Cadastro de relatórios simplificado — 11/10/2026

## Comportamento

- No formulário de envio: Adicionar pessoa a este envio → nome, celular e células → Adicionar ao envio. O contato externo fica selecionado sem criar uma conta de usuário.
- No grupo: Adicionar pessoa ao grupo → os mesmos campos → Adicionar ao grupo. O contato fica selecionado imediatamente, inclusive antes de uma nova leitura do servidor.
- Busca de celular sem resultado preenche o cadastro. Números novos em listas coladas têm um botão próprio de cadastro; nome e células continuam explícitos.
- Quem estiver pendente recebe um cartão com nome, celular e Copiar link de ativação no próprio envio ou grupo. O convite usa o bot existente; nenhuma chave por pessoa é exigida.
- A confirmação se atualiza enquanto o cartão e seu convite estiverem abertos. O telefone confirmado habilita Enviar teste e liberar. Somente esse clique pede o teste; a página não envia mensagens automaticamente.
- Telefones prontos reutilizam o vínculo. Convites de outro número, token ou expirados não são reutilizados.
- A lista de envios identifica pessoas pendentes e oferece Concluir destinatários. Prévia, teste e ativação automática ficam bloqueados até a leitura completa dos integrantes e sua preparação.
- Distribuição individual, deduplicação, células autorizadas, calendário, período e painel permanecem no backend existente. Nenhum bot, token, agendamento, destinatário ou membro real é alterado por esta publicação de interface.

- Em Destinatários, Ver link de ativação abre o cartão da pessoa com a ação em destaque. O telefone é salvo separadamente; a geração do link e qualquer teste exigem o clique explícito correspondente.

## Limite da plataforma

Ter Telegram instalado não permite ao bot iniciar uma conversa privada por número de telefone. A pessoa precisa abrir o convite, iniciar a conversa e confirmar o telefone uma vez. Referência: https://core.telegram.org/bots#how-are-bots-different-from-users.

## Validação

- Lint e typecheck: aprovados.
- Suíte unitária: 212 arquivos, 1.333 testes aprovados.
- Requisitos de banco: os sete passos de validação do job database-release do workflow atual foram inspecionados e aprovados. São configuração local e seis consultas públicas de release; nenhuma migração foi executada.
- Evidência da interface publicada e testes de navegador: registrada no artefato de entrega após a publicação.
