# Menu lateral: organização e interação

O LeoFlow reúne as 30 páginas existentes em cinco grupos: Operação (7), Consultas (5), Gestão (7), Pessoas e capacidade (6) e Administração (5). PCP, Alertas e Reposição ficam em Operação; Operadores fica em Pessoas. Rótulos curtos e ícones específicos são usados no menu, preservando os nomes completos, rotas e permissões do catálogo.

No computador, a lateral abre com o mouse ou foco de teclado e recolhe imediatamente ao escolher uma página, inclusive a página atual. Os grupos abrem e fecham independentemente. A busca filtra somente destinos autorizados, ignora acentos e mantém o menu aberto até a escolha. O grupo da página atual abre ao navegar; escolhas explícitas de grupos ficam salvas por usuário no navegador. Busca, permissões e dados do setor não são armazenados nessas preferências.

Setor e busca ficam no topo; tema, notificações reais e perfil ficam no rodapé. A lista central tem rolagem própria. O menu recolhido e aberto mantêm as mesmas alturas e posições para não trocar o destino sob o cursor. No celular e em telas por toque, o menu usa um drawer com foco contido, Escape, fechamento após navegação e camadas acima do Copilot. O perfil móvel continua utilizável sobre esse drawer.

A organização usa a mesma autorização das páginas, incluindo a permissão independente de Operadores e o acesso restrito às abas de Configurações. Páginas ocultas, aliases e permissões administrativas continuam no catálogo. Não há mudanças no banco nem consultas novas; o contador de notificações mantém sua leitura existente por usuário e setor.

Alterações apenas de filtros ou abas na query da URL preservam o foco e a digitação da página. A seleção explícita de um destino no menu continua fechando a lateral, mesmo na rota atual.

O cabeçalho compartilhado permite quebra de linha das ações quando a lateral está aberta, mantendo os filtros dentro do conteúdo em telas menores.

Validação: 118 testes focais, lint, tipos e build de produção aprovados. Os 22 casos únicos de navegador cobrem geometria em 1440/1366 px, drawer em 390 px, temas claro/escuro, perfil acima do overlay, reentrada após navegação, busca e navegação durante preparação de 30.000 peças. Os filtros do painel ficaram dentro do conteúdo e do viewport nos dois temas e tamanhos de computador. As capturas foram conferidas nos dois temas e nos três tamanhos.

A verificação da publicação também corrigiu uma falha preexistente no teste de notificações finais da coleta: a extração de um bloco deixava um separador de linha extra e a inicialização assíncrona do PGlite podia sobrescrever o código de falha durante a limpeza. O teste remove o delimitador exato e aplica o código de falha depois da limpeza, preservando a comparação integral do SQL. Em ambiente isolado com PGlite 0.3.7, os 46 checks passaram; o controle negativo terminou com código 1. Nenhuma função SQL, fixture ou workflow foi alterado.
