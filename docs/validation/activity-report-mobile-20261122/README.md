# Logs, alertas, relatório operacional e desenhos no celular

Validação local de 22/11/2026, sobre `366d1eb4eb5750cf3ec76196b30b4d1438062b23`.

## Correções

- Atividade do navegador: login, retomada, logout e navegação passam por confirmação do servidor. Eventos não confirmados permanecem em fila local por conta/projeto/setor, com reenvio idempotente e aviso visível. Credenciais não são persistidas na fila. Um evento rejeitado não bloqueia os próximos eventos válidos. A identidade é obtida pelo servidor, não pelo nome enviado pelo cliente.
- Sessões: a página de logs lista conexões confirmadas nos últimos dois minutos no setor selecionado. Uma saída confirmada encerra a sessão; o reenvio de uma saída antiga não encerra um novo login. Fechar uma aba sem logout é refletido pela janela de dois minutos.
- Alertas: menu com **Editar regra** e **Duplicar regra**. A edição preserva o ID e a revisão existente, inclusive em regras personalizadas criadas por duplicação.
- Relatório: consulta paginada de todas as fontes, com ordenação estável, verificação de duplicidades e limite explícito de 100 mil linhas por fonte. Erros não são apresentados como agregações completas. Nomes legados de célula com espaços são normalizados. Carga é consultada por lote de importação + pedido em `pcp_order_load_assignments`; lote geral vem da importação PCP; pedido e cliente usam os vínculos de pedido atuais ou legados. Status encerrado aparece em português. Lotes são associados à atividade pelo ID, sem misturar códigos repetidos em importações diferentes.
- Consulta móvel: desenhos carregados em lote para os resultados, antes da abertura dos detalhes. O cache autorizado é compartilhado com a visualização ampliada. Origem ambígua ou arquivo referenciado ausente gera mensagem e nova tentativa; não é escolhido outro desenho por aproximação.

## Evidência local

- Suíte completa: **575 arquivos / 5.067 testes aprovados** (`npx vitest run --maxWorkers=2`).
- Após os ajustes finais da fila e dos desenhos: **34 testes aprovados** nos três arquivos afetados, incluindo cinco casos novos; autenticação e fila também passaram em uma execução de **39 testes**.
- Migração em PostgreSQL local via PGlite: **7 testes aprovados** (`node --test tests/audit/client-activity.test.mjs`). Inclui a função real de seleção/validação de setor, identidade autenticada, idempotência, permissões, logout, reenvio de sessão antiga e exclusão de presença transitória sem bloquear a remoção de contas nem alterar o histórico.
- Playwright: **11 testes aprovados**, com larguras de 390 e 1.280 px. Cenários de falha/recuperação/paginação dos logs, edição de regras, relatório com 1.201 apontamentos e dois desenhos a partir do BMP de referência real do repositório.
- Conferência adicional da ampliação dos desenhos: **2 testes aprovados**, verificando os limites do diálogo em ambas as larguras.
- Relatório sintético: 1.201 apontamentos × 2 peças = 2.402 peças; meta 4.804; eficiência 50%; três páginas da API (0, 500 e 1.000). Carga CARGA-42, lote geral 14001 e pedido 780022 conferidos separadamente.
- Desenhos: duas miniaturas carregadas antes de abrir detalhes, com um único download privado compartilhado. Ampliação com todas as legendas e sem ultrapassar a tela.
- `npm run lint`, `npm run typecheck`, `python3 scripts/audit_collection_rollout.py --repo .` e `git diff --check`: aprovados.
- Build Vite/PWA local concluído. As chaves utilizadas nos testes de navegador/build são sintéticas; esse artefato local não deve ser enviado à produção. A publicação usa o build do workflow com as variáveis reais e seus gates.

Os testes de interface interceptam todas as requisições Supabase e bloqueiam a rede externa. Não criam usuários, apontamentos, alertas ou mensagens em produção. A primeira execução simultânea de toda a suíte com build/navegador foi interrompida por disputa de recursos; a execução completa limitada a dois workers passou. Os seletores dos novos testes foram ajustados ao texto com unidade e à seção recolhida de medidas no celular.

Não houve teste em aparelho físico. As capturas abaixo são de navegador local com dados de validação. A confirmação de produção deve ser registrada separadamente depois da migração e publicação.

## Capturas

- [Relatório completo](relatorio-1280.png)
- [Desenhos nos resultados do celular](desenhos-390.png)
- [Desenho ampliado no celular](desenho-ampliado-390.png)
- [Logs confirmados e sessões recentes](logs-confirmados.png)

## Ordem de publicação e recuperação

1. Confirmar os testes locais e os checks do PR.
2. Aplicar `client_activity_audit_v1` no projeto `uozuzdfvnufsjsonswag`. A migração é aditiva e não reescreve o histórico existente.
3. Publicar o frontend pelo fluxo normal da `main`, após os gates de release.
4. Conferir o SHA servido por `leoflow.net` e a existência/permissões das novas funções.

Se for necessário reverter o frontend, as funções e a tabela privada podem permanecer: não modificam os fluxos anteriores. Não excluir `system_audit_logs`, a tabela de presença ou as filas locais durante recuperação. Registros anteriores sem identidade não são atribuídos retroativamente a alguém por suposição.
