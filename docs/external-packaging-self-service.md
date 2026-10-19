# Conciliação de faltantes: revisão pela própria consulta

O CSV oficial pode conter produtos acabados, ferragens e componentes que não constam como unidades no PCP de corte. A regra `official_lot_order_v1` aceita automaticamente um produto sem Item correspondente quando o lote e o pedido existem na composição autorizada. Essa associação conserva o produto como faltante do pedido, sem atribuir a ele o código físico de uma chapa ou presumir sua composição.

## Associação e revisão

1. O servidor valida os bytes originais, lote, pedido, quantidade, Item, cliente e descrição. Códigos físicos e grupos de quantidade equivalentes mantêm as validações existentes.
2. Quando as associações completas falham por ausência do Item no PCP, lote + pedido bastam para aceitar a linha oficial, inclusive com diferenças em cliente, descrição e medidas. `match_method=order_scope` mantém os dados e a quantidade originais, sem `root_piece_id` ou `piece_id`. O relatório pode ser confirmado; os produtos dessas linhas permanecem faltantes do pedido e somente o complemento físico do PCP recebe baixa. A prévia distingue quantidades declaradas, peças físicas e faltantes por pedido. Etiquetas e reposições de componentes exigem vínculo físico.
3. A consulta expõe as demais pendências revisáveis separadamente da paginação dos detalhes. O responsável pode vincular um acabado aos componentes reais do mesmo lote e pedido. Eles permanecem faltantes e seguem o fluxo canônico de reposição. Vínculos revisados têm precedência; uma composição revisada cuja especificação mudou exige nova revisão.
4. Itens fora do PCP podem ser declarados individualmente ou em uma seleção explícita de até 500 linhas, com justificativa. Permanecem documentados como faltantes externos, sem unidade física, baixa, etiqueta ou evidência produtiva inventada.
5. A decisão fica associada ao lote, pedido, Item, descrição, cliente, quantidade e ocorrência da linha. Relatórios futuros do mesmo lote reaproveitam decisões de arquivos concluídos; mudança de quantidade exige revisão de uma composição manual. Uma composição nunca pode reservar o mesmo componente duas vezes.
6. Recalcular arquivo salvo usa o CSV persistido e as regras atuais. Não confirma nem aplica as baixas automaticamente. As prévias anteriores à nova regra precisam ser recalculadas.
7. Aplicar relatório oficial mantém a confirmação expressa, a revalidação do estado atual e os blocos retomáveis. Lote divergente, pedido inexistente, quantidade inválida, referências físicas duplicadas/incompatíveis, bloqueios de qualidade, expedição, reposições abertas e mudanças posteriores continuam exigindo correção.

Perfis operacionais ativos (`operator`, `supervisor`, `quality_manager`, `manager` e `admin`) podem carregar, revisar e aplicar o CSV automaticamente, mesmo quando a antiga permissão individual está ausente ou falsa. É uma operação do lote inteiro dentro do setor autorizado, independentemente da célula do operador. O cadastro de usuário informa essa disponibilidade automática. Visualizadores/auditores continuam com a opção de autorização individual.

Os endpoints mantêm autenticação, conta ativa, acesso à consulta, setor autorizado, pertencimento de todo o lote ao setor, validações do arquivo e uma prévia do próprio responsável. Nenhuma leitura de coletor, produção individual, pontuação ou OEE é fabricada. Essa regra não concede permissões de administração de usuários, exclusão de lotes ou alteração de cadastros.

## Consultas e desempenho

As assinaturas de desenho/especificação são calculadas somente nos grupos que precisam delas. As atualizações e reservas da lista usam índices temporários por linha, raiz física e grupo. O TSV sem aspas usa processamento por linhas/campos; arquivos com aspas continuam no parser original, inclusive campos multilinha. Limites de bytes, campos e linhas permanecem aplicados.

Verificações históricas do planejador no banco de produção em 18/10/2026, antes da regra por lote + pedido, sem confirmar baixas:

| Lote | Unidades PCP | Linhas CSV | Associadas automaticamente | Linhas a revisar | Tempo SQL |
| --- | ---: | ---: | ---: | ---: | ---: |
| 15924 | 2.701 | 91 | 79 | 12 | 3.249 ms |
| 15926 | 1.942 | 468 | 445 | 23 | 2.493 ms |
| 15937 | 2.549 | 2.553 | 2.440 | 113 | 3.997 ms |

São medições isoladas de planejamento via conexão administrativa com o contexto de autorização configurado. Não representam o tempo de rede, aplicação completa, capacidade simultânea nem confirmação de coleta em um segundo. Os hashes dos arquivos e os resultados completos ficam no diretório privado de evidências da tarefa, fora do repositório.

Revalidação com `official_lot_order_v1`, em 18/10/2026, usando os arquivos persistidos e encerrando a transação de planejamento sem aplicar baixas:

| Lote | Faltantes declaradas | Peças físicas faltantes | Produtos por lote + pedido | Fora do PCP revisados | Complemento físico | Inválidas / conflitos |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 15926 | 468 | 445 | 23 | 0 | 1.497 | 0 / 0 |
| 15924 | 91 | 79 | 11 | 1 | 2.622 | 0 / 0 |
| 15937 | 2.553 | 2.440 | 113 | 0 | 109 | 0 / 0 |

Essas categorias têm identidades distintas: produto acabado da montagem não é uma unidade de chapa cortada. A soma de faltantes do CSV não precisa coincidir com a população física do PCP. Os produtos por pedido permanecem no relatório, enquanto o complemento usa exclusivamente as raízes físicas conhecidas.

## Validação e reversão

`node tests/external-reconciliation/database.mjs` verifica as regras históricas, isolamento de setor/usuário, composição explícita, reserva exclusiva, faltantes externos, reutilização, quantidade alterada, parser e reversões. Os testes de métricas, progresso parcial, acesso a lotes concluídos e interface permanecem nas verificações da funcionalidade.

As migrações têm transações e guardas de corpo/ACL nos RPCs existentes. Reverter a otimização de desempenho restaura as funções anteriores sem remover registros. Reverter a funcionalidade de decisões externas é recusado quando há histórico externo que exige preservação; nesse caso deve-se corrigir para frente. Não há mudança de plano ou compute.
