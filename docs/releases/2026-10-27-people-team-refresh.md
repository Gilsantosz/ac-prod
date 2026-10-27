# Atualização integrada após vínculos de equipe

Salvar a equipe em Usuários agora atualiza as consultas de Pessoas, férias, calendário, capacidade, Operadores, candidatos a vínculo, diretório por turnos e colaboradores do relatório diário. Páginas já consultadas ficam marcadas para buscar a base atual ao voltar. A criação de usuário e as alterações de supervisor e de operador usam o mesmo mecanismo.

A atualização relê o servidor; não copia colaboradores nem permissões de mensagens entre telas. Leituras anteriores ao salvamento são canceladas. As quantidades em rascunho no relatório diário permanecem no formulário e não são salvas automaticamente.

Outras abas recebem uma sinalização de atualização contendo somente identificadores e um nonce. Mudanças do próprio perfil e de operadores também são acompanhadas pelo Realtime já publicado no projeto. Há reconciliação a cada 30 segundos em abas visíveis e online para vínculos privados ou eventos não recebidos, além da recuperação ao voltar à aba ou reconectar. Eventos de um setor encerrado são descartados.

Quando a equipe do próprio usuário muda, a sessão relê seu perfil autorizado sem esperar a janela de debounce de foco. Nenhum evento concede acesso; permissões e filtros continuam vindo do servidor.

Não houve migração de banco nem alteração de vínculos reais nesta correção.

Verificações incluem: mutação real da página Usuários atualizando uma equipe aberta; atualização de três famílias de consultas e de páginas inativas; propagação entre abas; isolamento de setor e logout; revalidação de perfil; lista do relatório diário recebendo um novo colaborador enquanto mantém a produção não salva; e regressões de Pessoas, férias e capacidade em navegador.

Validação antes da integração: 180 testes unitários/de componentes aprovados em três grupos (95 + 79 + 6), 28 testes Playwright aprovados, ESLint, TypeScript, build de produção, orçamento de carregamento e varredura de segredos dos arquivos alterados aprovados. O cenário de navegador usa respostas sintéticas e não altera os dados operacionais.
