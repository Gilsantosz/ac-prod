# Marcenaria e seletor de setor do Modo TV — 12/10/2026

O menu lateral e o título da página Marcenaria usam `Hammer`, mantendo o tamanho, a cor e o estilo dos componentes de navegação existentes.

Removidas as duas inserções do seletor flutuante inferior (`SectorWorkspaceRoute` e `AppLayout`). O Modo TV usa somente o seletor do cabeçalho do Dashboard, com o mesmo fluxo de validação de setor. A navegação normal e o cabeçalho móvel mantêm seus controles existentes.

Validação: lint, typecheck e build de produção concluídos; 28 testes em cinco arquivos passaram. Os cinco fluxos de navegador passaram na versão compilada, com HTTP e WebSocket Supabase interceptados por dados sintéticos. O fluxo de TV confirma seletor único, troca CS → LSM → CS, escolha de célula, limpeza da seleção anterior e opções restritas ao novo setor; os demais fluxos verificam navegação móvel, revogação e isolamento de dados.

Sem alteração de dados produtivos, permissões ou configuração de envio de relatórios.
