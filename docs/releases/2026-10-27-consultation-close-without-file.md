# Selecionar lote para baixa sem arquivo

A Consulta de Lotes e Pedidos oferece “Selecionar para baixa” nos cartões de lotes em andamento, nos resultados de busca por lote geral e nos lotes vinculados ao pedido/lote consultado. A seleção usa o UUID da importação autorizada e não aplica nenhuma baixa. O painel selecionado recebe foco e mostra o lote, a origem do cadastro e o alcance integral sobre os pedidos vinculados.

“Dar baixa sem arquivo” abre o controle de encerramento administrativo que já existe no Histórico PCP: prévia do servidor, motivo, frase de confirmação, processamento em blocos, recibo, retomada explícita e atualização das consultas. A ação continua restrita a administradores ativos com acesso ao setor e a todos os pedidos do lote. Ela declara a conclusão informada pelo responsável; não consulta nem modifica o Promob remoto e não cria coleta de operador, pontuação ou OEE.

O painel selecionado fica fora da lista paginada para preservar a janela e o recibo quando o lote encerrado desaparece da lista de andamento. Trocar de lote, pedido, conta ou setor invalida a seleção. O encerramento continua a ser registrado no Supabase e pode ser consultado no Histórico PCP. Os nomes e contagens da prévia continuam vindo do servidor.

Nenhuma migração ou baixa de lote real foi executada nesta entrega. A consulta de metadados do Supabase confirmou que os corpos das seis funções de autorização, prévia, confirmação, aplicação, leitura e interrupção correspondem ao contrato de banco testado no repositório.

Validação: 155 testes unitários/de componentes direcionados aprovados; 64 verificações de serviço; 215 verificações de encerramento administrativo e 183 de métricas em PostgreSQL isolado; quatro cenários Playwright de baixa e navegação em 1280 px e 390 px. A seleção e a prévia também foram conferidas visualmente. ESLint, TypeScript, build e orçamento de carregamento aprovados. As APIs do navegador foram interceptadas com dados sintéticos.

O preparo do banco de teste foi corrigido para aplicar somente as migrações anteriores ao rollout de encerramento antes de instalá-lo. O carregamento indiscriminado de migrações posteriores estava falhando por dependência temporal; os guardas de integridade permanecem ativos e as 215 verificações passaram.

A execução ampla de consultas encontrou quatro falhas preexistentes (três expectativas antigas de busca por medidas e uma contagem de leituras de etiquetas). As mesmas quatro falhas foram reproduzidas em uma cópia isolada de `main` no commit `71298e0`, sem esta alteração. Elas não foram ocultadas nem modificadas nesta entrega.
