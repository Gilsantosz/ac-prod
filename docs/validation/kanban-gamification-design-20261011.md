# Kanban e Gamificação — visual e comportamento

As páginas `/rastreabilidade` e `/gamificacao` seguem as referências fornecidas: títulos escuros, superfícies claras, indicadores compactos, ícones por etapa/célula, ações verdes no Kanban e azuis na Gamificação. O tema escuro mantém contraste e os filtros continuam consultando dados do setor autorizado.

## Kanban

- Navegação visível acima das colunas: Voltar, Avançar e Ir para etapa. As setas desabilitam nos limites reais do quadro.
- Todas as etapas têm coluna e atalho, inclusive sem lotes. A escolha da etapa altera somente a rolagem horizontal, sem saltar a página verticalmente.
- O quadro admite foco pelo teclado: setas esquerda/direita, Home e End. A preferência de movimento reduzido é respeitada.
- Colunas compactas, cabeçalhos coloridos e estado vazio consistente. Recolher/expandir tem nome acessível e `aria-expanded`.
- Agrupamentos por lista, capa/cliente e carga preservados. Buscar, Histórico, atualização de dados e modal de KPIs continuam funcionando.
- A barra horizontal permanece sincronizada com o quadro. O tamanho é recalculado ao mudar o conteúdo ou a largura disponível.

## Gamificação

- Ranking e metas em painéis separados; comparação por célula, operador, dupla e equipe, com filtros de célula/unidade e seleção de mês.
- Indicadores e tabela com ícones de células e cores de turnos. Metas em azul, regras em seção expansível e aviso de qualidade exibido uma vez por tabela.
- Erro apresenta mensagem clara, detalhes expansíveis e tentativa de recuperação. Falha de autorização/consulta oculta o ranking anterior.
- Volume coletivo conta uma vez; participação individual é rateada explicitamente. Peças, metros, chapas e capas não se misturam.
- Sem dados ou medição comparável, não se inventam participantes, produção ou percentuais.

## Causas corrigidas no banco real

1. O leitor passou a usar `sector_workspace.production_entries`, mas `gamification_quantity_v1` recebe o tipo composto da tabela original. A conversão por nome de campo usa somente a linha já autorizada, sem nova leitura nem alteração de privilégios.
2. A associação de participantes fazia uma varredura RLS do histórico completo de eventos, mesmo sem equipes correspondentes. A nova consulta materializa as equipes autorizadas, inclusive encerradas, e procura o evento por sua chave única apenas quando existe equipe para o líder e a célula. A sessão do evento continua prevalecendo sobre os metadados de apontamento manual.

A conferência utilizou o projeto Supabase `uozuzdfvnufsjsonswag`, perfil autenticado ativo e cabeçalhos dos setores reais. Setembro/2026: 2.357 apontamentos válidos no LSM e 2.357 no agregado do ranking; CS teve zero em sua própria consulta. Outubro/2026 estava sem apontamentos válidos nos dois setores.

No `EXPLAIN ANALYZE` da consulta de setembro do LSM, a forma original levou 20.164 ms; a forma otimizada levou 3.060 ms. A varredura de eventos deixou de executar quando não havia equipe correspondente. Essas medidas descrevem a execução observada nessa base e nesse período.

Ambas as migrações preservam `SECURITY INVOKER`, caminho de busca, timeout, visões de setor, permissões e quantidades. São reversíveis por scripts que restauram exatamente a definição anterior; o primeiro rollback restaura a incompatibilidade antiga e exige leitor compatível.

## Validação

- 35 testes direcionados: ranking, metas vigentes, calendário, temas, nomes/rotas e histórico de equipes.
- 19 verificações PostgreSQL isoladas: reprodução da incompatibilidade, mais de 2.000 lançamentos, unidades decimais, individual/dupla/trio, apontamento manual, precedência da sessão, equipe encerrada, isolamento por setor, mês vazio, anônimo/inativo, idempotência e rollback exato de ambas as correções.
- 7 testes no bundle da aplicação: cliques e teclado em 390/1280/1586 px, filtros, mês, unidade, recuperação de falha, troca de setor e celular/modo escuro. Todo HTTP do Supabase é simulado e seus WebSockets são bloqueados.
- 4 cenários existentes do fluxo de equipes no navegador passaram, combinando celular/desktop e claro/escuro.
- Lint, tipos, auditoria de rollout, verificação de segredos e build concluídos. O novo teste do banco está incluído no workflow de equipes e ranking.

A evidência de publicação e a conferência autenticada do bundle servido são registradas separadamente após a implantação.

## Correção complementar confirmada na conferência publicada

A leitura real do Kanban também excedeu o timeout no RPC `get_traceability_piece_groups_v1(uuid[])` ao agregar todos os lotes. Os logs identificaram SQLSTATE 57014 dentro das visões de setor. O RPC, suas permissões e a política de acesso permanecem os mesmos.

O cliente passa a ler quatro lotes por chamada, com no máximo duas chamadas simultâneas. Um timeout divide o bloco em dois; erro de autorização, resposta incompleta ou falha em um único lote interrompe a operação. Cada resposta é conferida por quantidade e identificadores de lotes, e os blocos completos são reunidos antes de exibir o quadro. A leitura usa o sinal de cancelamento da query e verifica a identidade do contexto do setor em cada etapa, impedindo mistura de setores durante a navegação.

Na base real, o RPC autenticado concluiu a leitura dos quatro lotes mais pesados do LSM (1.495 peças, 46 grupos) com statement_timeout de oito segundos. Também concluiu oito lotes recentes (182 peças, 20 grupos). Os testes exercitam mais de 2.000 peças, limites de concorrência, divisão após timeout, erro de autorização, lote único indisponível, lotes inesperados, mudança de setor e cancelamento.

O primeiro carregamento apresenta estado de consulta e indicadores sem confirmação, evitando mostrar zero como resultado de uma consulta ainda em andamento ou indisponível. O conjunto direcionado, agora com 48 testes, passou.


## Navegação direta por clique

Os botões e a seleção de etapa saltam diretamente para a posição horizontal solicitada. Isso mantém a navegação previsível inclusive em WebViews que suspendem animações de rolagem. A rolagem manual e sua barra sincronizada continuam disponíveis. Os testes de desktop executam também com preferência de movimento normal; o celular cobre movimento reduzido.
