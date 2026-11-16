# Envio de relatórios: referência visual, cadastro e tipos

A tela de WhatsApp foi alinhada à referência fornecida para Envio de relatórios: cabeçalho com categoria, abas segmentadas, canais com ícones e três áreas de configuração, documento e acompanhamento. O layout usa a largura disponível e reorganiza as áreas em tablet/celular, com os tokens claros e escuros do LeoFlow.

O botão **Cadastrar telefone** reutiliza o cadastro persistente autorizado por setor. Depois da confirmação da gravação e atualização dos contatos, o destinatário fica selecionado. Não é necessário criar conta de sistema nem vincular Telegram para usar este fluxo de WhatsApp.

**Resumo diário de produção** mantém o texto anterior. **Produção e metas por célula** apresenta a tabela e gera mensagem própria a partir do mesmo snapshot autorizado. Células sem produção positiva não entram; metas indisponíveis não são inventadas e totais de unidades diferentes não são somados. A escolha participa da identidade da prévia e da revalidação antes do envio. O resumo visual fica congelado na fila com o texto.

Validação local:

- 21 testes de renderer e cálculos, incluindo escopo, ausência de notas privadas, unidades diferentes, tipo inválido e compatibilidade do resumo diário.
- 26 testes do Worker, incluindo tipo persistido, replay, revalidação e isolamento.
- 7 testes dos controles e formulário de contato; verificações de tipos, ESLint e Deno.
- Navegador com aplicação completa: cadastro do telefone, seleção do contato salvo, troca de tipo, prévia e confirmação explícita. Supabase e gateway interceptados; nenhuma mensagem real enviada.
- Capturas de 1440 px claro/escuro, 390 px claro/escuro e 1024 px claro. Dados de contato e produção nas imagens são sintéticos.

A publicação requer atualizar a função `telegram-reports` antes do gateway e depois publicar o frontend pelos gates existentes. Nenhuma migração de banco, novo segredo ou novo plano é necessário. O fluxo mantém confirmação pelo usuário; não ativa agendamentos de WhatsApp.

Capturas sintéticas: [desktop claro](1440-light-preview.png), [desktop escuro](1440-dark-preview.png), [celular escuro](390-dark.png) e [cadastro no celular](390-dark-contact.png).
