# Baixas manuais, ações do PCP e fechamento de menus

## Defeitos reproduzidos

Em produção, a página de baixas solicitava `cells.type`. A tabela real contém `id`, `name`, `description`, `active`, `notes`, `shift_hours` e `created_at`; a consulta inválida retorna `42703` e interrompe todo o catálogo, deixando a seleção de lotes desabilitada. O mesmo erro foi observado no aplicativo publicado com sessão autorizada.

Na capacidade, o filtro usava `people-reference-period` em um `div`. O CSS de férias usa essa classe para um `details` e posiciona o conteúdo interno de forma absoluta. Após visitar férias ou ausências, esse estilo permanecia carregado e deixava as datas permanentemente flutuantes.

## Correção

- Consultar apenas `id,name,active`, mantendo a filtragem de células e lotes pelo setor e pelas permissões existentes. O estado vazio identifica o setor selecionado.
- Após a confirmação da RPC existente, invalidar as famílias reais de produção, relatórios, lotes e produção observada em Pessoas e capacidade. Respostas incertas e confirmações atrasadas de outro setor não alteram o contexto atual.
- Separar a classe do filtro de capacidade, mantendo os dois campos de data e o layout previsto.
- Dar fechamento externo e por Escape aos menus nativos de período, consulta, células, referências, busca Kanban, histórico PCP e origem dos painéis. Accordions de conteúdo mantêm seu funcionamento.
- Usar a pilha de Dialog nos três modais personalizados de Operadores. O AlertDialog compartilhado cancela ao clicar no fundo, sem executar a ação de confirmação. Interações internas, portais filhos e bloqueios de fechamento durante operações pendentes continuam respeitados.
- Manter o Histórico integrado ao PCP/Retaguarda e retirar seu atalho da barra lateral. Rota, alias e linha da matriz de permissões continuam disponíveis, com as mesmas autorizações.
- Posicionar o seletor de arquivos abaixo do campo Plano de corte, como o seletor de pasta das imagens. Os três seletores de arquivos, pasta e imagens usam azul. Seleção múltipla, arraste, prévia, confirmação e retomada continuam usando os mesmos handlers.

## Validação

- 53 testes unitários focais em 10 arquivos; 12 regressões do serviço de volume.
- 99 testes adicionais de navegação, permissões e seletores do PCP, em quatro arquivos.
- 13 cenários de navegador: baixas em 1440/390 px e claro/escuro; saldo, clique duplo, resposta perdida, consulta sem edição e troca de setor; filtros com o CSS de férias carregado, presets e fechamento externo.
- Mais cinco cenários de navegador do PCP: quatro contextos de importação com seletores reais de arquivo/pasta e uma navegação de histórico integrado, sem o atalho lateral. O cenário de Hoje também confirma fechamento, reabertura, estado selecionado e nova consulta.
- Fixtures de células rejeitam colunas inexistentes, em vez de aceitar silenciosamente a consulta incorreta.
- Lint, tipos e build/PWA aprovados. Gate de publicação preservado sem alterações.
- Banco consultado somente para diagnóstico. Nenhuma migration, ampliação de acesso, carga remota ou baixa sintética em produção.

Os cenários com gravação usam respostas interceptadas. A confirmação no domínio publicado deve consultar lotes e saldos sem registrar uma baixa de fábrica artificial.
