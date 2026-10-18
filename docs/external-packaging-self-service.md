# Conciliação de faltantes: revisão pela própria consulta

O CSV oficial pode conter produtos acabados, ferragens e componentes que não constam como unidades no PCP de corte. Uma descrição semelhante não comprova a composição de uma montagem. O relatório continua bloqueado enquanto existirem linhas sem associação ou conflitos de estado.

## Associação e revisão

1. O servidor valida os bytes originais, lote, pedido, quantidade, Item, cliente e descrição. Códigos físicos e grupos de quantidade equivalentes mantêm as validações existentes.
2. A consulta expõe todas as pendências revisáveis separadamente da paginação dos detalhes. O responsável pode vincular um acabado aos componentes reais do mesmo lote e pedido. Eles permanecem faltantes e seguem o fluxo canônico de reposição.
3. Itens fora do PCP podem ser declarados individualmente ou em uma seleção explícita de até 500 linhas, com justificativa. Permanecem documentados como faltantes externos, sem unidade física, baixa, etiqueta ou evidência produtiva inventada.
4. A decisão fica associada ao lote, pedido, Item, descrição, cliente, quantidade e ocorrência da linha. Relatórios futuros do mesmo lote reaproveitam decisões de arquivos concluídos; mudança de quantidade exige revisão. Uma composição nunca pode reservar o mesmo componente duas vezes.
5. Recalcular arquivo salvo usa o CSV persistido e as regras atuais. Não confirma nem aplica as baixas automaticamente.
6. Aplicar relatório oficial mantém a confirmação expressa, a revalidação do estado atual e os blocos retomáveis. Bloqueios de qualidade, expedição, reposições abertas e mudanças posteriores continuam impedindo baixas indevidas.

Todos os novos endpoints exigem a autorização específica de conciliação, o setor correto, acesso integral ao lote e uma prévia do próprio responsável. Nenhuma leitura de coletor, produção individual, pontuação ou OEE é fabricada.

## Consultas e desempenho

As assinaturas de desenho/especificação são calculadas somente nos grupos que precisam delas. As atualizações e reservas da lista usam índices temporários por linha, raiz física e grupo. O TSV sem aspas usa processamento por linhas/campos; arquivos com aspas continuam no parser original, inclusive campos multilinha. Limites de bytes, campos e linhas permanecem aplicados.

Verificações pontuais do planejador no banco de produção em 18/10/2026, sem confirmar baixas:

| Lote | Unidades PCP | Linhas CSV | Associadas automaticamente | Linhas a revisar | Tempo SQL |
| --- | ---: | ---: | ---: | ---: | ---: |
| 15924 | 2.701 | 91 | 79 | 12 | 3.249 ms |
| 15926 | 1.942 | 468 | 445 | 23 | 2.493 ms |
| 15937 | 2.549 | 2.553 | 2.440 | 113 | 3.997 ms |

São medições isoladas de planejamento via conexão administrativa com o contexto de autorização configurado. Não representam o tempo de rede, aplicação completa, capacidade simultânea nem confirmação de coleta em um segundo. Os hashes dos arquivos e os resultados completos ficam no diretório privado de evidências da tarefa, fora do repositório.

## Validação e reversão

`node tests/external-reconciliation/database.mjs` verifica as regras históricas, isolamento de setor/usuário, composição explícita, reserva exclusiva, faltantes externos, reutilização, quantidade alterada, parser e reversões. Os testes de métricas, progresso parcial, acesso a lotes concluídos e interface permanecem nas verificações da funcionalidade.

As migrações têm transações e guardas de corpo/ACL nos RPCs existentes. Reverter a otimização de desempenho restaura as funções anteriores sem remover registros. Reverter a funcionalidade de decisões externas é recusado quando há histórico externo que exige preservação; nesse caso deve-se corrigir para frente. Não há mudança de plano ou compute.
